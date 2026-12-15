import noteLinks from "../../../../packages/shared/src/noteAppLink.cjs";
import shared from "../../../../packages/shared/src/botRunner.cjs";
import { noteProperties } from "../lists/properties.js";
import { setNoteProperty } from "../lists/setProperty.js";
import { loadPrivacyState } from "../privacy/state.js";
import { openNote } from "../tools/notes/setArea.js";
import { toolWriteNote } from "../tools/notes/write.js";
import { callRunner } from "./runnerClient.js";
import { accounts, profile, saveAccount, updateAccount } from "./agyVault.js";

const ok = (data) => [data, 200];
const refuse = (message) => [{ error: "refused", message }, 409];
const stale = () => refuse("Account or setup changed. Refresh and test again.");
const id = (value) =>
  typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const fields = {
  status: [],
  "login-start": [],
  "login-finish": ["loginId", "code"],
  "login-cancel": ["loginId"],
  models: ["accountRef"],
  test: ["model", "accountRef"],
  select: ["model", "accountRef"],
  refresh: ["revision", "accountRef"],
  disconnect: ["revision", "accountRef"],
  "restore-account": ["revision", "accountRef"],
  pause: ["revision"],
  resume: ["revision"],
};
export const isGoogle = (a) =>
  a.harness === "antigravity" ||
  (a.op === "switch" &&
    typeof a.testId === "string" &&
    a.testId.startsWith("agy-")) ||
  ["pause", "resume", "restore-account"].includes(a.op);
export function validGoogle(a) {
  const keys = a.op === "switch" ? ["testId", "revision"] : fields[a.op];
  if (
    !Array.isArray(keys) ||
    Object.keys(a).some((k) => !["bot", "op", "harness", ...keys].includes(k))
  )
    return false;
  if (a.harness !== undefined && a.harness !== "antigravity") return false;
  if (
    keys.includes("revision") &&
    !(typeof a.revision === "string" && a.revision && a.revision.length <= 512)
  )
    return false;
  if (
    keys.includes("loginId") &&
    !(typeof a.loginId === "string" && /^[a-f0-9]{32}$/.test(a.loginId))
  )
    return false;
  if (
    keys.includes("model") &&
    !(
      typeof a.model === "string" &&
      /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(a.model)
    )
  )
    return false;
  if (
    (a.accountRef !== undefined ||
      ["restore-account", "disconnect"].includes(a.op)) &&
    !id(a.accountRef)
  )
    return false;
  if (
    a.code !== undefined &&
    !(typeof a.code === "string" && /^[A-Za-z0-9/_.+~=-]{12,300}$/.test(a.code))
  )
    return false;
  return (
    a.op !== "switch" ||
    (typeof a.testId === "string" && /^agy-[a-f0-9-]{36}$/.test(a.testId))
  );
}
export function editSetup(body, changes) {
  for (const [key, value] of Object.entries(changes)) {
    const next = setNoteProperty(body, key, value);
    if (next.error) return null;
    body = next.text;
  }
  return body;
}

export async function googleAct(ask, store, session, env, card, person) {
  const { op, bot, model, accountRef } = ask;
  const { workspaceId, userId: owner } = store.actor;
  if (!owner || !card?.mine || (ask.code && !person))
    return refuse("Use the private sign-in window.");
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return stale();
  const args = [store, session.scope, privacy.rules, privacy.overrides];
  const note = await openNote(...args, card.path);
  const revision = note.etag;
  if (
    !revision ||
    !note.body ||
    (ask.revision !== undefined && ask.revision !== revision)
  )
    return stale();
  const p = noteProperties(note.body);
  if (
    [
      "mail_name",
      "belongs_to",
      "harness",
      "model",
      "billing",
      "antigravity_account",
      "paused",
      "runs_on",
    ].some((k) => p[k] !== card.props[k])
  )
    return stale();
  const current = shared.runSettings(p);
  const managed = shared.runsOnCloudflare(p);
  if (!managed && p.paused !== "true")
    return refuse("Pause the existing reader before migration.");
  const where = { workspaceId, bot };
  const call = (body) =>
    callRunner(
      env,
      "/antigravity",
      { ...where, owner, ...body },
      { timeoutMs: 140000 },
    );
  const entries = await accounts(store, bot);
  const entry = entries.find((e) =>
    op === "switch"
      ? e.meta.antigravity.probe?.testId === ask.testId
      : !accountRef || e.meta.antigravity.ref === accountRef,
  );
  const account = entry?.meta.antigravity;
  if (op === "status") {
    const status = await callRunner(env, "/status", where);
    return ok({
      revision,
      current,
      paused: p.paused === "true",
      active: status?.active ?? null,
      lastError: status?.lastError ?? null,
      state: account ? "connected" : "disconnected",
      configuredAccount: p.antigravity_account,
      accounts: entries.map(({ meta }) => ({
        accountRef: meta.antigravity.ref,
        createdAt: meta.createdAt,
      })),
      accountRef: account?.ref,
      models: account?.models,
      quota: account?.quota,
      previous: p.claude_model,
    });
  }
  if (op.startsWith("login-")) {
    const loginId = ask.loginId ?? crypto.randomUUID().replaceAll("-", "");
    if (op === "login-finish" && !ask.code) {
      const saved = entries.find((e) => e.meta.antigravity.loginId === loginId)
        ?.meta.antigravity;
      if (saved)
        return ok({
          state: "connected",
          accountRef: saved.ref,
          models: saved.models,
          quota: saved.quota,
          revision,
        });
    }
    const key =
      op === "login-finish"
        ? btoa(
            String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
          )
        : undefined;
    const result = await call({ op, loginId, key, code: ask.code });
    if (result?.state === "pending") {
      const page = card.path.replace(/\/about\.md$/, "");
      const link =
        store.appOrigin && session.workspaceSlug
          ? noteLinks.noteLinkUrl(
              store.appOrigin,
              session.workspaceSlug,
              page,
            ) +
            "?connect=antigravity&loginId=" +
            loginId
          : undefined;
      return ok({
        state: "pending",
        loginId,
        url: result.url,
        expires: result.expires,
        link,
        next: "Open Google’s URL, then paste the single-use code only in the private Context link. Poll login-finish with loginId only.",
      });
    }
    if (["expired", "denied", "cancelled"].includes(result?.state))
      return ok({ state: result.state });
    if (result?.state !== "connected")
      return refuse("Google sign-in failed. Start a new sign-in.");
    const ref = await saveAccount(store, bot, key, result, loginId);
    return ref
      ? ok({
          state: "connected",
          accountRef: ref,
          models: result.models,
          quota: result.quota,
          revision,
        })
      : stale();
  }
  async function write(changes) {
    const content = editSetup(note.body, changes);
    if (!content) return stale();
    const written = await toolWriteNote(...args, {
      path: card.path,
      content,
      expected_etag: revision,
    });
    if (written.isError) return stale();
    const handoff = await callRunner(env, "/next-run", where);
    return ok({
      ok: true,
      current: shared.runSettings(noteProperties(content)),
      ...(!handoff?.ok
        ? { warning: "Check runner activity to confirm handoff." }
        : {}),
    });
  }
  if (op === "pause" || op === "resume") {
    if (!managed) return refuse("Finish managed setup first.");
    return write({ paused: String(op === "pause") });
  }
  if (!entry) return refuse("Connect Google Antigravity first.");
  if (op === "disconnect") {
    if (
      p.antigravity_account === account.ref &&
      current.harness === "antigravity"
    )
      return refuse("Switch away before disconnecting.");
    return (await updateAccount(store, entry, null))
      ? ok({ state: "disconnected" })
      : stale();
  }
  const auth = await profile(store, entry);
  if (!auth) return stale();
  if (op === "switch") {
    const probe = account.probe;
    if (
      probe.path !== card.path ||
      probe.revision !== revision ||
      probe.until <= Date.now()
    )
      return stale();
    if (!(await updateAccount(store, entry, auth, {}))) return stale();
    const changes = {
      runs_on: "cloudflare",
      harness: "antigravity",
      model: probe.model,
      billing: "subscription",
      antigravity_account: account.ref,
    };
    if (!managed) changes.direct_mail_since = String(Date.now());
    if (managed && current.harness === "claude-code")
      Object.assign(changes, {
        claude_model: current.model,
        claude_billing: current.billing,
      });
    if (managed && current.harness === "codex")
      changes.codex_model = current.model;
    if (current.harness === "antigravity")
      Object.assign(changes, {
        previous_antigravity_account: p.antigravity_account,
        previous_antigravity_model: current.model,
      });
    return write(changes);
  }
  if (op === "select")
    return account.models.some((row) => row.id === model)
      ? ok({ model, accountRef: account.ref, revision })
      : refuse("Choose a listed model.");
  const result = await call({
    op: op === "test" ? "test" : "models",
    ...auth,
    model,
  });
  if (result?.state !== "connected")
    return refuse(
      "Google could not verify this account, quota or model. Setup is unchanged.",
    );
  const { models, quota, data } = result;
  const probe =
    op === "test"
      ? {
          testId: "agy-" + crypto.randomUUID(),
          model,
          revision,
          path: card.path,
          until: Date.now() + 300000,
        }
      : null;
  if (
    !(await updateAccount(
      store,
      entry,
      { key: auth.key, data },
      { models, quota, probe },
    ))
  )
    return stale();
  return ok({
    state: "connected",
    accountRef: account.ref,
    revision,
    model,
    models,
    quota,
    testId: probe?.testId,
    billing: "subscription",
  });
}
