import folders from "../../../../packages/shared/src/botFolders.cjs";
import routines from "../../../../packages/shared/src/areaRoutines.cjs";
import { areasRootOf, botCards } from "../tools/notes/botCards.js";
import noteLinks from "../../../../packages/shared/src/noteAppLink.cjs";
import shared from "../../../../packages/shared/src/botRunner.cjs";
import { noteProperties } from "../lists/properties.js";
import { setNoteProperty } from "../lists/setProperty.js";
import { loadPrivacyState } from "../privacy/state.js";
import { openNote } from "../tools/notes/noteChange.js";
import { toolWriteNote } from "../tools/notes/write.js";
import { callRunner } from "./runnerClient.js";
import { accounts, profile, saveAccount, updateAccount } from "./agyVault.js";
import { environmentLoginState } from "./environmentSignIns.js";
import {
  chooseFor, clearSharedProbe, environmentOfCard, fallbackListAfter, loginsOf, movesOldMainToBackup, previewTest,
  previousClaudeFor, probeLoginState, readSharedProbe, sameLoginState, saveSharedProbe, sharedHarnessOn, sharedProbeOf, sharedRefusalWords, sharedStatusOf, switchedCardFor,
} from "./sharedHarness.js";

async function hookState(store, bot) {
  if (typeof store.botHooks !== "function") return "unknown";
  const answer = await store.botHooks({ action: "list" }).catch(() => null);
  if (!Array.isArray(answer?.hooks)) return "unknown";
  if (answer.hooks.some((row) => row.bot === bot)) return "present";
  return answer.hooks.length >= 100 ? "unknown" : "clear";
}

const ok = (data) => [data, 200];
const refuse = (message, extra = {}) => [{ error: "refused", message, ...extra }, 409];
const stale = () => refuse("Account or setup changed. Refresh and test again.");
const id = (value) =>
  typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const fields = {
  create: ["name"],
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
  "restore-paused": ["revision"],
};
export const isGoogle = (a) =>
  a.harness === "antigravity" ||
  (a.op === "switch" &&
    typeof a.testId === "string" &&
    a.testId.startsWith("agy-")) ||
  ["pause", "resume", "restore-account"].includes(a.op);
export function validGoogle(a) {
  if (
    a.op === "create" &&
    (typeof a.name !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9 -]{0,39}$/.test(a.name))
  )
    return false;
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

export async function createGoogleBot(ask, store, session) {
  const owner = store.actor.name;
  if (!store.actor.userId || !/^@[a-z0-9][a-z0-9-]{0,39}$/i.test(owner ?? ""))
    return refuse("Choose a personal account.");
  const root = await areasRootOf(store);
  const cards = await botCards(store, {
    root,
    owners: [owner],
    name: ask.name,
  });
  const name = ask.name.trim();
  const bot = folders.newBotMailName(cards, name, owner);
  if (folders.sameOwnerClash(cards, name, owner) || ask.bot !== bot)
    return refuse("Check the name. Existing bots must use Setup.");
  const path = folders.newCardPath(routines.botsHome(root), name, owner);
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return stale();
  const content = editSetup("---\n---\n", {
    holder: name,
    kind: "agent",
    bot: "antigravity",
    belongs_to: owner,
    mail_name: bot,
    reach: "mail",
    works_in: [],
    paused: "true",
    runs_on: "cloudflare",
    harness: "antigravity",
    billing: shared.ANTIGRAVITY_SIGN_IN,
  });
  if (!content) return stale();
  const result = await toolWriteNote(
    store,
    session.scope,
    privacy.rules,
    privacy.overrides,
    { path, content },
    { mustCreate: true },
  );
  return result.isError
    ? refuse("Could not create the bot. Check for an existing card.")
    : ok({ bot, path, paused: true });
}

export async function googleAct(ask, store, session, env, card, person) {
  const { op, bot, model, accountRef } = ask;
  const flagOn = sharedHarnessOn(session);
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
  async function sharedFacts() {
    try {
      const environment = await environmentOfCard({ props: p, path: card.path, store, session, env });
      const logins = await loginsOf({ store, bot, environment });
      return { environment, logins };
    } catch {
      return null;
    }
  }
  if (!managed && (p.reach === "webhook" || (p.works_in?.length ?? 0) > 0))
    return refuse(
      "Self-hosted migration requires a paused direct-mail card without assigned areas.",
    );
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
    let extra = {};
    if (flagOn && current.billing === shared.CLAUDE_SIGN_IN) {
      const facts = await sharedFacts();
      if (facts === null) return refuse("Couldn’t check logins. Try again.");
      extra = sharedStatusOf({ props: p, environment: facts.environment, logins: facts.logins });
    }
    return ok({
      revision,
      current,
      paused: p.paused === "true",
      active: status?.active ?? null,
      lastError: status?.lastError ?? null,
      health: status?.health ?? null,
      webhook: await hookState(store, bot),
      directMailSince: p.direct_mail_since,
      canRestorePaused: entries.some(
        (e) => e.meta.antigravity.migration?.path === card.path,
      ),
      previousAccount: p.previous_antigravity_account,
      previousModel: p.previous_antigravity_model,
      codexModel: p.codex_model,
      state: account ? "connected" : "disconnected",
      configuredAccount: p.antigravity_account,
      accounts: entries.map(({ meta }) => ({
        accountRef: meta.antigravity.ref,
        createdAt: meta.createdAt,
      })),
      accountRef: account?.ref,
      models: account?.models,
      quota: account?.quota,
      previous: flagOn ? previousClaudeFor(p) : p.claude_model,
      ...extra,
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
      // The note redirect strips query parameters. Link directly to the
      // signed-in console, including for a routed MCP store without appOrigin.
      const origin = store.appOrigin || noteLinks.appOriginOf(env);
      const slug = (session.workspaceSlug || store.actor.workspaceSlug)?.replace(/^@/, "");
      const link = origin && slug
        ? origin + "/console/@" + encodeURIComponent(slug) +
          "?note=" + encodeURIComponent(page) +
          "&connect=antigravity&loginId=" + loginId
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
  if (op === "restore-paused") {
    const saved = entries.find(
      (e) => e.meta.antigravity.migration?.path === card.path,
    )?.meta.antigravity.migration;
    if (
      !saved ||
      current.harness !== "antigravity" ||
      p.paused !== "true" ||
      !p.direct_mail_since
    )
      return stale();
    const state = await callRunner(env, "/status", where);
    if (
      !state ||
      state.status !== 200 ||
      state.state !== "idle" ||
      state.active
    )
      return refuse("Wait for an idle runner before restoring.");
    return write({ ...saved.settings, paused: "true" });
  }
  if (op === "pause" || op === "resume") {
    if (!managed) return refuse("Finish managed setup first.");
    if (
      op === "resume" &&
      p.direct_mail_since &&
      (await hookState(store, bot)) !== "clear"
    )
      return refuse("Check and remove the old webhook before resuming.");
    return write({ paused: String(op === "pause") });
  }
  if (flagOn && managed && entries.length === 0 && current.billing === shared.CLAUDE_SIGN_IN && op === "switch" && typeof ask.testId === "string" && ask.testId.startsWith("agy-")) {
    const sharedProbe = await readSharedProbe(store, bot).catch(() => null);
    if (sharedProbe === null || sharedProbe.testId !== ask.testId)
      return refuse("This test is no longer valid. Test again. Your bot is unchanged.");
    {
      const changed = () => refuse("This bot’s setup changed. Check the current provider, then test again.");
      if (sharedProbe.revision !== revision || ask.revision !== revision || sharedProbe.path !== card.path) return changed();
      if (!Number.isFinite(sharedProbe.until) || sharedProbe.until <= Date.now()) {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("This test is no longer valid. Test again. Your bot is unchanged.");
      }
      const facts = await sharedFacts();
      if (facts === null) return refuse("Couldn’t check logins. Try again.");
      if (facts.environment === null) {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("The login you tested was removed or reconnected. Test again.");
      }
      if (await probeLoginState(store, facts.environment, sharedProbe) === null) {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("The login you tested was removed or reconnected. Test again.");
      }
      const selected = await chooseFor({ store, session, env, card, props: p, bot, provider: "google", model: sharedProbe.model, environment: facts.environment, pinned: `antigravity/${sharedProbe.account}` });
      if (selected.refused || selected.signIn !== "environment") {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("The login you tested was removed or reconnected. Test again.");
      }
      const opened = await environmentLoginState(facts.environment.environmentStore, facts.environment.name, "antigravity", sharedProbe.account).catch(() => null);
      if (!sameLoginState(sharedProbe, opened)) {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("The login you tested was removed or reconnected. Test again.");
      }
      const sharedOnly = !Object.values(facts.logins.own).some(Boolean);
      const content = switchedCardFor({
        text: note.body,
        target: { harness: "antigravity", model: sharedProbe.model, billing: sharedProbe.billing, shared: true },
        moves: movesOldMainToBackup(p, sharedOnly),
      });
      if (content === null) return changed();
      const written = await toolWriteNote(...args, { path: card.path, content, expected_etag: revision });
      if (written.isError) return changed();
      await clearSharedProbe(store, bot, sharedProbe.testId).catch(() => null);
      const handoff = await callRunner(env, "/next-run", where);
      return ok({ ok: true, current: shared.runSettings(noteProperties(content)),
        ...(handoff?.ok ? {} : { warning: "Saved. The runner couldn’t confirm the handoff. Check its activity." }) });
    }
  }
  if (flagOn && managed && entries.length === 0 && current.billing === shared.CLAUDE_SIGN_IN && ["models", "test"].includes(op)) {
    const facts = await sharedFacts();
    if (facts === null) return refuse("Couldn’t check logins. Try again.");
    if ((facts.logins.shared?.antigravity ?? []).length > 0) {
      if (op === "models") {
        const status = sharedStatusOf({ props: p, environment: facts.environment, logins: facts.logins });
        return ok({ state: "connected", revision, model: ask.model, models: (status.shared.google.models ?? []).map((id) => ({ id })), billing: shared.ANTIGRAVITY_SIGN_IN });
      }
      if (typeof model !== "string" || model === "") return refuse("Choose a model first.");
      const selected = await chooseFor({ store, session, env, card, props: p, bot, provider: "google", model, environment: facts.environment });
      if (selected.refused || selected.signIn !== "environment") {
        const words = sharedRefusalWords({ provider: "google", logins: facts.logins, person, operation: op });
        return refuse(words.message, words.retryAt !== undefined ? { retryAt: words.retryAt } : {});
      }
      const login = facts.environment === null ? null : await environmentLoginState(facts.environment.environmentStore, facts.environment.name, "antigravity", selected.credential.account).catch(() => null);
      if (login === null) return refuse("The login you tested was removed or reconnected. Test again.");
      const result = await call({ op: "test", ...(selected.credential.profile ?? {}), model });
      if (result?.state !== "connected") {
        if (result?.stage === "unavailable") return refuse("Google did not list this exact model. Refresh models and choose again.");
        if (result?.stage === "exhausted") return refuse("Google’s included quota is exhausted. No paid credits were used.");
        if (result?.stage === "account") return refuse("Google sign-in expired. Reconnect to verify the account.");
        return refuse("Google could not verify this account, quota or model. Setup is unchanged.");
      }
      const afterLogin = facts.environment === null ? null : await environmentLoginState(facts.environment.environmentStore, facts.environment.name, "antigravity", selected.credential.account).catch(() => null);
      if (!sameLoginState(login, afterLogin)) return refuse("The login you tested was removed or reconnected. Test again.");
      const testId = "agy-" + crypto.randomUUID();
      const probe = sharedProbeOf({ testId, revision, path: card.path, harness: "antigravity", model, environment: facts.environment, login, until: Date.now() + 300000 });
      if (await saveSharedProbe(store, bot, probe) === null) return stale();
      const sharedOnly = !Object.values(facts.logins.own).some(Boolean);
      const meta = await previewTest({
        text: note.body, props: p, target: { harness: "antigravity", model, billing: shared.ANTIGRAVITY_SIGN_IN, shared: true },
        sharedOnly, store, bot, environment: facts.environment, logins: facts.logins, env, session,
      });
      return ok({ state: "connected", revision, model, models: result.models, ...(facts.environment.payer === null ? { quota: result.quota } : {}), testId, billing: shared.ANTIGRAVITY_SIGN_IN, ...meta });
    }
  }
  if (!entry) return refuse("Connect Google Antigravity first.");
  if (op === "disconnect") {
    if (account.migration && p.direct_mail_since)
      return refuse(
        "Restore the original paused configuration before deleting its backup.",
      );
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
    const before = [
      "harness",
      "billing",
      "model",
      "runs_on",
      "direct_mail_since",
      "antigravity_account",
      "previous_antigravity_account",
      "previous_antigravity_model",
    ];
    const migration = !managed
      ? {
          path: card.path,
          settings: Object.fromEntries(before.map((k) => [k, p[k] ?? null])),
        }
      : undefined;
    if (
      !(await updateAccount(store, entry, auth, migration ? { migration } : {}))
    )
      return stale();
    const changes = {
      runs_on: "cloudflare",
      harness: "antigravity",
      model: probe.model,
      billing: shared.ANTIGRAVITY_SIGN_IN,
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
    if (managed && current.harness === "antigravity")
      Object.assign(changes, {
        previous_antigravity_account: p.antigravity_account,
        previous_antigravity_model: current.model,
      });
    if (flagOn && managed && movesOldMainToBackup(p, false)) {
      const nextFallbacks = fallbackListAfter(p, "antigravity");
      if (nextFallbacks !== null) changes.fallbacks = nextFallbacks;
    }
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
  if (result?.state !== "connected") {
    if (result?.stage === "unavailable")
      return refuse(
        "Google did not list this exact model. Refresh models and choose again.",
      );
    if (result?.stage === "exhausted")
      return refuse(
        "Google’s included quota is exhausted. No paid credits were used.",
      );
    if (result?.stage === "account")
      return refuse("Google sign-in expired. Reconnect to verify the account.");
    return refuse(
      "Google could not verify this account, quota or model. Setup is unchanged.",
    );
  }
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
    billing: shared.ANTIGRAVITY_SIGN_IN,
  });
}
