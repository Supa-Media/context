/**
 * An environment's paid OpenRouter credential. Unlike a network secret it can only pay for
 * runs whose card selects OpenRouter. The key never becomes a general-purpose host login.
 * A matching per-bot key wins. Only cloud runs support explicit sharing to another member.
 */
import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import { readNoteForGateway } from "../tools/dispatch.js";
import { changeMeta, checkedSecret, deleteEntry, listMeta, newEntryId, writeEntry } from "../vault/entries.js";
import { call } from "../machines/jobCalls.js";
import { credentialShaped } from "./credential.js";
import { environmentOf } from "./environment.js";
import { environmentSignInsOn } from "./environmentSignIns.js";

const BILLING = "openrouter-key";
const scope = (store) => [store, store.encryptionKey, store.actor.workspaceId];
const shaped = (value) => credentialShaped(value) && /^sk-or-/.test(value.trim());

export function environmentPays(meta, userId, name) {
  return !!userId && botEnvironment.validName(name) && meta?.createdBy === userId && meta.madeBy === "bot-runner"
    && meta.runnerOpenRouter?.environment === name && meta.runnerOpenRouter.billing === BILLING;
}

export function environmentKeys(entries, user, name) {
  return entries.filter(({ meta }) => environmentPays(meta, user, name))
    .sort((a, b) => b.meta.updatedAt - a.meta.updatedAt);
}

async function entriesFor(store, name) {
  const entries = await listMeta(...scope(store), { requireComplete: true });
  return environmentKeys(entries, store.actor.userId, name);
}

export async function saveEnvironmentOpenRouter(store, session, env, card, ask, { readNote = readNoteForGateway } = {}) {
  const user = store?.actor?.userId;
  const name = ask.environment;
  if (!environmentSignInsOn(env) || !user || !store.actor.workspaceId || !card?.mine || !botEnvironment.validName(name))
    return { error: "Choose one of your own environments." };
  if (ask.billing !== BILLING || !shaped(ask.secret)) return { error: "Enter a valid OpenRouter key." };
  const found = await environmentOf({ path: card.path, props: { environment: name } }, { store, session, readNote, env });
  if (found.environment?.name !== name || found.environment.payer) return { error: "Choose one of your own environments." };
  const [earlier] = await entriesFor(store, name);
  const now = Date.now();
  const meta = {
    type: "secret", name: `${name} OpenRouter`, sites: [], fields: [], people: [user], createdBy: user,
    createdAt: earlier?.meta.createdAt ?? now, updatedAt: now, madeBy: "bot-runner",
    runnerOpenRouter: { environment: name, billing: BILLING, version: crypto.randomUUID(), recipients: [] },
  };
  await writeEntry(...scope(store), { id: earlier?.id ?? newEntryId(), meta, secret: { fields: [], runner: { token: ask.secret.trim() } } });
  return { ok: true };
}

export async function disconnectEnvironmentOpenRouter(store, name) {
  const entries = await entriesFor(store, name);
  for (const { id } of entries) await deleteEntry(store, id);
  return { ok: true, removed: entries.length > 0, removedAccounts: [] };
}

export async function environmentOpenRouterFacts(store, name) {
  const [entry] = await entriesFor(store, name);
  return { saved: !!entry, recipients: (entry?.meta.runnerOpenRouter.recipients ?? []).map(({ handle }) => handle) };
}

/** Bind a grant to a member id and this key revision. Revocation works even after a rename or departure. */
export async function shareEnvironmentOpenRouter(store, env, name, recipient, allow, callWorkspace = call) {
  const { userId, workspaceId } = store.actor;
  const [entry] = await entriesFor(store, name);
  const version = entry?.meta.runnerOpenRouter.version;
  if (!version) return { error: "Save an OpenRouter key in this environment first." };
  const conflict = { error: "The saved key changed. Check the environment and retry." };
  if (store.capabilities?.conditionalWrite === false) return { error: "This vault does not support sharing." };
  const handle = recipient.replace(/^@/, "").toLowerCase();
  let member = null;
  if (allow) {
    const found = await callWorkspace(env, workspaceId, "ws.machine.logins", { act: "whose", handle });
    if (found?.ok !== true || !found.userId || found.userId === userId) return { error: "Choose another current workspace member." };
    member = found.userId;
  }
  const result = await changeMeta(...scope(store), entry.id, (meta) => {
    if (!environmentPays(meta, userId, name) || meta.runnerOpenRouter.version !== version) return null;
    const recipients = meta.runnerOpenRouter.recipients.filter((r) => r.handle !== handle && r.id !== member);
    if (allow) recipients.push({ handle, id: member });
    return { ...meta, updatedAt: Date.now(), runnerOpenRouter: { ...meta.runnerOpenRouter, recipients } };
  });
  return result.meta ? { ok: true, recipient: handle, allowed: allow } : conflict;
}

function mayUse(meta, owner, name, user) {
  return environmentPays(meta, owner, name) && (user === owner || meta.runnerOpenRouter.recipients.some((r) => r.id === user));
}

export async function environmentKeyFacts(store, session, env, card, facts, { readNote = readNoteForGateway } = {}) {
  if (!card?.mine || !environmentSignInsOn(env) || card.props?.billing !== BILLING || (facts.saved && facts.billing === BILLING)) return facts;
  const { environment } = await environmentOf(card, { store, session, readNote, env });
  if (!environment || (environment.payer && card.props.runs_on !== "cloudflare")) return facts;
  const user = store.actor.userId;
  const owner = environment.payer ?? user;
  const entries = await listMeta(...scope(store), { requireComplete: true });
  const [entry] = environmentKeys(entries, owner, environment.name);
  if (!entry || !mayUse(entry.meta, owner, environment.name, user)) return facts;
  return { saved: true, billing: BILLING, ends: null, source: "environment" };
}

export async function openEnvironmentOpenRouter(store, name, bot, owner) {
  const user = store.actor.userId;
  const entries = await listMeta(...scope(store), { requireComplete: true });
  const own = entries.filter(({ meta }) => meta?.createdBy === user && meta.runner?.bot === bot)
    .sort((a, b) => b.meta.updatedAt - a.meta.updatedAt)[0];
  if (own?.meta.runner.billing === BILLING) return null;
  const [entry] = environmentKeys(entries, owner, name);
  if (!entry) return null;
  const secret = await checkedSecret(...scope(store), entry.id, (meta) => mayUse(meta, owner, name, user));
  const token = secret?.runner?.token;
  return shaped(token) ? { token, billing: BILLING, account: "openrouter" } : null;
}
