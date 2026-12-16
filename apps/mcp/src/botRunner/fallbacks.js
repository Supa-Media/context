// Ordered, private references only. Sign-ins stay in their provider vault entries.
// A failed launch can advance one position. Only the owner can rewind the list.
import { readMeta, changeMeta, writeEntry } from "../vault/entries.js";
import { fingerprint } from "./switch.js";
import { connection } from "./codexVault.js";
import { accounts } from "./agyVault.js";
import { openCredential } from "./credential.js";
import { loadPrivacyState } from "../privacy/state.js";
import { openNote } from "../tools/notes/setArea.js";
import shared from "../../../../packages/shared/src/botRunner.cjs";

const stale = () => ({ error: "Setup changed. Reopen Harness and test again." });
const scope = (store) => [store, store.encryptionKey, store.actor.workspaceId];
const primary = (card) => {
  const { harness, model, billing } = shared.runSettings(card.props);
  return JSON.stringify([card.path, harness, model, billing, card.props.antigravity_account ?? null]);
};
async function digest(value) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
export const fallbackOps = new Set([
  "fallback-list",
  "fallback-add",
  "fallback-remove",
  "fallback-up",
  "fallback-use",
  "fallback-reset",
]);
export function validFallback(ask) {
  const fields = ["bot", "op"];
  if (ask.op !== "fallback-list") {
    if (typeof ask.revision !== "string" || !ask.revision || ask.revision.length > 512) return false;
    fields.push("revision");
    if (ask.op !== "fallback-reset") {
      if (typeof ask.testId !== "string" || !/^(agy-)?[a-f0-9-]{36}$/.test(ask.testId)) return false;
      fields.push("testId");
    }
  }
  return Object.keys(ask).every((k) => fields.includes(k));
}
async function read(store, bot, card) {
  const owner = store.actor?.userId;
  if (!owner || !card.mine || !store.encryptionKey) return null;
  const id = "v" + (await digest(JSON.stringify(["bot-fallbacks", store.actor.workspaceId, owner, bot]))).slice(0, 24);
  const meta = await readMeta(...scope(store), id);
  if (meta && (meta.createdBy !== owner || meta.fallbacks?.bot !== bot)) throw Error("Account mismatch");
  const plan = meta?.fallbacks;
  const base = primary(card);
  return {
    id,
    meta,
    plan:
      plan?.base === base
        ? plan
        : {
            bot,
            base,
            revision: plan?.revision ?? "empty",
            selected: null,
            list: [],
          },
  };
}
async function commit(store, state, changes) {
  const { id, meta, plan } = state;
  const next = { ...plan, ...changes, revision: crypto.randomUUID() };
  const now = Date.now();
  if (!meta) {
    const owner = store.actor.userId;
    const created = await writeEntry(
      ...scope(store),
      {
        id,
        meta: {
          type: "secret",
          name: plan.bot + " fallback order",
          sites: [],
          fields: [],
          people: [owner],
          createdBy: owner,
          createdAt: now,
          updatedAt: now,
          madeBy: "bot-runner",
          fallbacks: next,
        },
        secret: { fields: [] },
      },
      { onlyIf: { absent: true } },
    );
    return created ? next : null;
  }
  const result = await changeMeta(...scope(store), id, (current) =>
    current.createdBy === store.actor.userId && current.fallbacks?.revision === plan.revision
      ? { ...current, updatedAt: now, fallbacks: next }
      : null,
  );
  return result.meta?.fallbacks;
}
const view = (plan) => ({
  revision: plan.revision,
  selected: plan.selected,
  fallbacks: plan.list.map(({ testId, harness, model, ref }) => ({
    testId,
    harness,
    model,
    ...(harness === "antigravity" ? { account: "Google " + ref.slice(-6) } : {}),
  })),
});

async function tested(store, session, card, ask) {
  const { bot, testId, revision } = ask;
  const saved = await accounts(store, bot);
  const google = saved.find((e) => e.meta.antigravity.probe?.testId === testId)?.meta.antigravity;
  const codex = (await connection(store, bot))?.meta;
  const previous = saved.find((e) => e.meta.antigravity.claudeProbe?.testId === testId)?.meta.antigravity.claudeProbe;
  const probe = google?.probe ?? previous ?? codex?.probe;
  if (
    !probe ||
    probe.testId !== testId ||
    probe.revision !== revision ||
    probe.path !== card.path ||
    probe.until <= Date.now()
  )
    return null;
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return null;
  const note = await openNote(store, session.scope, privacy.rules, privacy.overrides, card.path);
  if (note.etag !== revision) return null;
  const { model } = probe;
  if (google) return { testId, model, harness: "antigravity", ref: google.ref };
  if (probe.harness === "codex" && codex?.codex && !codex.codex.off)
    return { testId, model, harness: "codex", ref: codex.codex.version };
  const key = await openCredential(store, bot);
  if (
    probe.harness === "claude-code" &&
    key?.billing === shared.CLAUDE_SIGN_IN &&
    (await fingerprint(key.token)) === probe.key
  )
    return { testId, model, harness: "claude-code", ref: probe.key };
  return null;
}

export async function configureFallback(store, session, card, ask) {
  const state = await read(store, ask.bot, card);
  if (!state || !shared.runsOnCloudflare(card.props)) return stale();
  const { plan } = state;
  if (ask.op === "fallback-list") return view(plan);
  const list = [...plan.list];
  let selected = plan.selected;
  if (ask.op === "fallback-add") {
    const row = await tested(store, session, card, ask);
    if (!row) return stale();
    const current = shared.runSettings(card.props);
    if (
      (row.harness === current.harness &&
        row.model === current.model &&
        (row.harness !== "antigravity" || row.ref === card.props.antigravity_account)) ||
      list.some(
        (x) => x.testId === row.testId || (x.harness === row.harness && x.model === row.model && x.ref === row.ref),
      )
    )
      return { error: "This account and model are already in use." };
    list.push(row);
  } else {
    if (ask.revision !== plan.revision) return stale();
    const i = list.findIndex((x) => x.testId === ask.testId);
    if (ask.op === "fallback-reset") selected = null;
    else if (i < 0) return stale();
    else if (ask.op === "fallback-use") selected = ask.testId;
    else if (ask.op === "fallback-up" && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
    else if (ask.op === "fallback-remove" && ask.testId !== selected) list.splice(i, 1);
    else return stale();
  }
  const saved = await commit(store, state, { list, selected });
  return saved ? view(saved) : stale();
}

export async function fallbackRun(store, bot, card) {
  const plan = (await read(store, bot, card))?.plan;
  if (!plan?.list.length) return {};
  const index = plan.list.findIndex((row) => row.testId === plan.selected);
  const row = plan.list[index];
  return { row, revision: index + 1 < plan.list.length ? plan.revision : null };
}
export async function matchesLogin(row, credential) {
  if (row.harness === "codex") return credential.version === row.ref;
  if (row.harness === "claude-code") return (await fingerprint(credential.token)) === row.ref;
  return row.harness === "antigravity"; // openAntigravity already checked the exact ref and model.
}
export async function advance(store, bot, card, revision) {
  const state = await read(store, bot, card);
  if (!state || state.plan.revision !== revision) return false;
  const { list, selected } = state.plan;
  // Skip disconnected or replaced identities, without sending work to an untested login.
  for (const row of list.slice(list.findIndex((x) => x.testId === selected) + 1)) {
    if (row.harness === "antigravity") {
      const candidates = await accounts(store, bot);
      if (
        !candidates.some(
          (e) => e.meta.antigravity.ref === row.ref && e.meta.antigravity.models.some((m) => m.id === row.model),
        )
      )
        continue;
    } else if (row.harness === "codex") {
      const connected = (await connection(store, bot))?.meta.codex;
      if (connected?.off || connected?.version !== row.ref) continue;
    } else {
      const credential = await openCredential(store, bot);
      if (credential?.billing !== shared.CLAUDE_SIGN_IN || !(await matchesLogin(row, credential))) continue;
    }
    return !!(await commit(store, state, { selected: row.testId }));
  }
  return false;
}
