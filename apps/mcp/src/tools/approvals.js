/**
 * Pending approvals: a widening tool call held until a person says yes.
 *
 * A record lives in the bucket of the context the client connected to, under
 * `.context/approvals/`, like a proposal: customer-owned, exported with the
 * rest, and gone when the person decides or the record expires. It holds the
 * tool, its arguments exactly as the client sent them, who asked (the person
 * and the client), and a one-line summary a person can read. It never holds
 * a note's text beyond what the arguments themselves carry.
 *
 * Who may settle one is decided by the two callers (`agent/route.js` for a
 * texted YES, `http/approvals.js` for the app) and not here; this file only
 * refuses to settle a record for a person other than the one it was raised
 * for. An approval runs the call once, through the approver's own session,
 * and keeps the result for an hour so the client that asked can call again
 * with the same arguments and be handed what the person released.
 */

import { EVERY_CHAT, TEXTING_TTL_MS } from "../../../../packages/shared/src/texContract/asks.cjs";
import { listAllKeysWithLegacy } from "../notes/storage.js";
import { deleteWithLegacyFallback, getWithLegacyFallback } from "../storageLayout.js";
import { timestampSlug } from "../notes/paths.js";
import { recordChange } from "../activity/record.js";
import { toolError } from "./results.js";

import { APPROVALS_PREFIX, DONE_PREFIX, PENDING_PREFIX } from "./approvalKeys.js";

export { APPROVALS_PREFIX, DONE_PREFIX, PENDING_PREFIX, EVERY_CHAT, TEXTING_TTL_MS };

/**
 * A person has a day to answer in the app; a result waits an hour to be
 * collected. An ask on the texting thread listens for a yes until anything
 * else is texted either way (`disarmTexting`: their next text, a routine, a
 * check-in), so a yes always answers the last thing Tex asked. Twelve hours
 * is only the ceiling: half an hour lost a "yeah send" sent 51 minutes later
 * (2026-10-19), while a "yes" texted tomorrow still must not run today's ask.
 */
export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
export const DONE_TTL_MS = 60 * 60 * 1000;
/** The longest `detail` a record keeps: an email's copy, headers and all. */
export const DETAIL_CAP = 24_000;
/** Room for a payment question on the longest site, its last sentence whole (`vault/payUsed.js`). */
const SUMMARY_CAP = 600;
/** Most pending approvals one context holds; beyond it a new one is refused. */
export const PENDING_CAP = 50;

/** One call, as a stable key: the tool and its arguments with keys sorted. */
export function callKey(name, args) {
  return JSON.stringify({ name, args: stable(args) });
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined)
        .map((key) => [key, stable(value[key])]),
    );
  }
  return value;
}

async function readAll(store, prefix, ids = null) {
  // A record's key ends with its id (`createPending`): asked for some ids, only theirs are read.
  const keys = (await listAllKeysWithLegacy(store, prefix)).filter(({ key }) => ids === null || ids.some((id) => key.endsWith(`-${id}.json`)));
  // Read side by side, not one after another: a texted turn lists these
  // several times before its model runs, and fifty reads in a row held a
  // "hi Tex" for over a minute (2026-10-31).
  const read = await Promise.all(
    keys.map(async ({ key }) => {
      try {
        const object = await getWithLegacyFallback(store, key);
        if (!object) return null;
        const record = JSON.parse(await object.text());
        if (record?.claimed === true) {
          // Already answered (`settlePending`): nobody's to read again, and cleared here if its answer never got to.
          await deleteWithLegacyFallback(store, key).catch(() => {});
          return null;
        }
        return record && typeof record === "object" && typeof record.id === "string" ? { key, etag: object.etag, record } : null;
      } catch {
        // A record that cannot be read is one nobody can approve; it ages out.
        return null;
      }
    }),
  );
  return read.filter((entry) => entry !== null);
}

/** The client a group chat's Tex connects as (`agent/groupTurn.js`). */
const TEXTS_GROUP_CLIENT_ID = "context_texts_group";

/*
  The chat a texted ask was made in (Dev2, 2026-11-02): a group's key, or null
  for the person's own texts. A yes answers only an ask made in the chat it is
  said in. A record armed before asks carried their chat is the person's own
  texts' when Tex asked it there, and no chat's at all when a group's Tex did,
  so a yes reaches it nowhere: which group it was asked in is not known.
*/
function chatOfAsk(record) {
  if (Object.hasOwn(record, "chat_key")) return record.chat_key;
  return record.actor?.clientId === TEXTS_GROUP_CLIENT_ID ? undefined : null;
}

/**
 * A group chat's payment question. It is its asker's alone to answer and closes only as `vault/groupPay.js` says, so
 * what the asker is asked or texts in another chat leaves it open.
 */
export function isGroupPayAsk(record) {
  return record?.kind === "vault_pay" && (typeof record.actor?.chat === "string" || record.actor?.clientId === TEXTS_GROUP_CLIENT_ID);
}

function expired(record, now) {
  return typeof record.expires_at !== "number" || record.expires_at <= now;
}

/**
 * Every texted listing says which chat it is for: `EVERY_CHAT` reaches them
 * all, which is what the sweeping disarms want and what no path that settles
 * an ask may ask for. Leaving `chat` out used to reach them all silently, so
 * the filter guarded only the call sites that remembered it; it is now a
 * TypeError, because the cost of forgetting is a yes said in one chat
 * answering an ask held in another. One symbol for both sides (`texContract/asks.cjs`).
 */


/**
 * The pending approvals raised for this person, newest first; expired ones
 * are dropped. `texting: true` narrows to the ones asked on the texting
 * thread, which are the only ones a texted yes may settle; `chat` (a group's
 * key, null for their own texts, or `EVERY_CHAT`) is then required, and
 * narrows to the ones asked there. `onExpired` is handed each of theirs found past its time.
 */
export async function listPending(store, { userId, texting = false, chat, now = Date.now(), ids = null, onExpired = null }) {
  if (texting && chat === undefined) throw new TypeError("a texted listing names its chat, or EVERY_CHAT");
  const all = await readAll(store, PENDING_PREFIX, ids);
  await Promise.all(all.filter(({ record }) => expired(record, now)).map(({ key }) => deleteWithLegacyFallback(store, key).catch(() => {})));
  const live = [];
  for (const { key, etag, record } of all) {
    if (expired(record, now)) {
      if (record.actor?.userId === userId) onExpired?.(record);
      continue;
    }
    if (record.actor?.userId !== userId) continue;
    // A texted yes reaches only what the thread asked, lately, and has not
    // since moved on from (`disarmTexting`).
    if (texting && (record.texting !== true || (record.texting_until ?? record.expires_at) <= now)) continue;
    if (texting && chat !== EVERY_CHAT && chatOfAsk(record) !== chat) continue;
    live.push({ key, etag, record });
  }
  return live.sort((a, b) => b.record.created_at - a.record.created_at);
}

/** The pending record for exactly this call, by this person, or null. `match` narrows it further (`vault/pay.js`). */
export async function findPending(store, { name, args, userId, match = () => true, now = Date.now() }) {
  const key = callKey(name, args);
  const live = await listPending(store, { userId, now });
  return live.find(({ record }) => record.key === key && match(record)) ?? null;
}

/**
 * Raise a pending approval. Returns the record, or null when the context
 * already holds `PENDING_CAP` of them. `askedIn`: the group chat and the
 * person in it, from the server's grant (`vault/groupPay.js`).
 */
export async function createPending(
  store,
  { name, args, actor, tier, scopes, widening, detail, workspaceId, texting, armed = texting, kind, entryId, ttlMs, askedIn = null, now = Date.now() },
) {
  const all = await readAll(store, PENDING_PREFIX);
  if (all.filter(({ record }) => !expired(record, now)).length >= PENDING_CAP) return null;
  const id = crypto.randomUUID();
  const record = {
    id,
    tool: name,
    args: stable(args),
    key: callKey(name, args),
    summary: String(widening?.summary ?? name).slice(0, SUMMARY_CAP),
    audience: widening?.audience ?? "team",
    // What the person reads in full before saying yes, when a summary is not
    // enough: an email's whole copy (`emailGate.js`).
    ...(typeof detail === "string" && detail !== "" ? { detail: detail.slice(0, DETAIL_CAP) } : {}),
    workspace_id: workspaceId ?? null,
    actor: {
      userId: actor?.userId ?? null,
      clientId: actor?.clientId ?? null,
      client: typeof actor?.client === "string" ? actor.client.slice(0, 120) : null,
      ...(askedIn ?? {}),
    },
    tier: tier === "private" ? "private" : "team",
    scopes: Array.isArray(scopes) ? scopes.filter((scope) => typeof scope === "string") : [],
    // Raised for a texted ask, a record keeps that ask's twelve-hour life, but
    // is armed for a yes only when `armed` (`armForText`).
    texting: texting === true && armed === true,
    ...(texting === true ? { asked_by_text: true } : {}),
    ...(texting === true && armed === true ? { texting_until: now + TEXTING_TTL_MS, armed_at: now } : {}),
    // An ask that is not a held call (`vault/asks.js`): settled by its own
    // grant, never replayed.
    ...(typeof kind === "string" ? { kind } : {}),
    ...(typeof entryId === "string" ? { entry_id: entryId } : {}),
    created_at: now,
    expires_at: now + (Number.isFinite(ttlMs) ? ttlMs : texting === true ? TEXTING_TTL_MS : PENDING_TTL_MS),
  };
  await store.put(`${PENDING_PREFIX}${timestampSlug(new Date(now))}-${id}.json`, JSON.stringify(record));
  return record;
}

/** The question `found` (`findPending`) with a sentence added to its summary, or null when it changed since it was read. */
export async function addToSummary(store, { key, etag, record }, words) {
  const next = { ...record, summary: `${record.summary}. ${words}`.slice(0, SUMMARY_CAP) };
  return etag && (await store.put(key, JSON.stringify(next), { onlyIf: { etagMatches: etag } })) ? next : null;
}

/**
 * The same held call made again when the person was already shown it in an
 * earlier text and it still waits for their yes. It is not shown again: on
 * 2026-10-23 group Tex answered "what tools do you have" and "what models do
 * you use" each with the whole bug report it had asked about before, because
 * the model filed it again and every held call re-shows its ask. The model is
 * told instead, and answers what was asked.
 */
export function shownBefore(existing, now = Date.now()) {
  const record = existing?.record;
  return record?.texting === true && (record.texting_until ?? record.expires_at) > now;
}

/** What the model is told when `shownBefore`. */
export const ALREADY_ASKED =
  "Not shown again: this exact one already waits for their 👍 from an earlier text, and their yes or 👍 there still sends it. " +
  "Don't call it again. Answer what they asked in this text; if it's about this, say in a line that it's waiting above.";

/**
 * This thread asked for exactly this call again, and the person is about to be
 * told. A record that is already armed for the thread is returned as it is; one
 * that was raised by another client, or that the thread has since moved on
 * from, is armed afresh, so the ask line the person reads and the record their
 * yes releases are the same record. Returns the record the ask is about.
 */
export async function rearmForText(store, { key, etag, record }, texting, now = Date.now(), chat = null, shown = null) {
  const fresh = typeof shown === "string" && shown !== "" && shown !== record.shown_text;
  if (!texting || (!fresh && record.texting === true && (record.texting_until ?? record.expires_at) > now && chatOfAsk(record) === chat)) return record;
  // A card's payment ask keeps its own ten minutes: a texted yes never reaches an older one (`vault/pay.js`).
  const short = record.kind === "vault_pay";
  // When it was armed: a text Tex sends by itself after this is what a bare yes answers (`agent/askOvertaken.js`).
  // `shown_text`: the text the ask went out as, Tex's own words with the copy whole; a tapback is a yes only on it (`textedApprovals.js`).
  // A payment ask raised for the app and now sent by text is the text's from here on, never answered in both places.
  const armed = { ...record, ...(short ? { asked_by_text: true } : {}), texting: true, texting_until: short ? record.expires_at : now + TEXTING_TTL_MS, armed_at: now, chat_key: chat, ...(typeof shown === "string" && shown !== "" ? { shown_text: shown } : {}) };
  armed.expires_at = Math.max(record.expires_at ?? 0, armed.texting_until);
  // Only over the version that was read, as `disarmRecords` writes; one that has changed since is not armed.
  const put = await store.put(key, JSON.stringify(armed), etag ? { onlyIf: { etagMatches: etag } } : undefined);
  if (put === null) throw new Error("an ask is no longer waiting");
  return armed;
}

/**
 * The thread has moved on: a text that went to the model is not an answer to an
 * ask made before it, so no later bare yes may release one. Tex's asks live in
 * the texts and nowhere else (Dev2, 2026-10-22: a day of re-asks had left a
 * pile of them in the app, each a duplicate email one tap away), so a record
 * the thread has moved on from is dropped, not left for the app. One that
 * cannot be dropped is disarmed, which is the other safe direction.
 */
export async function disarmTexting(store, { userId, now = Date.now() }) {
  const armed = await listPending(store, { userId, texting: true, chat: EVERY_CHAT, now });
  return disarmRecords(store, armed.filter(({ record }) => !isGroupPayAsk(record)));
}

/** Every ask, anyone's, armed for a yes in this group chat. */
export async function armedInChat(store, { chat, now = Date.now() }) {
  return (await readAll(store, PENDING_PREFIX)).filter(
    ({ record }) => !expired(record, now) && record.texting === true && (record.texting_until ?? record.expires_at) > now && chatOfAsk(record) === chat,
  );
}

/**
 * Tex asked something in this group chat: a yes said there now answers that,
 * whoever it was put to (Dev2, 2026-11-02), so every ask armed in the chat,
 * anyone's, stops listening, except `keep`, the asks this reply arms.
 */
export async function disarmChat(store, { chat, keep = [], now = Date.now() }) {
  const kept = new Set(keep);
  const armed = (await armedInChat(store, { chat, now })).filter(({ record }) => !kept.has(record.id));
  return armed.length === 0 ? 0 : disarmRecords(store, armed);
}

/**
 * Drop these listed texted asks, or disarm one that cannot be dropped. Returns
 * how many could be neither: still armed, so a later bare yes would reach
 * them, and the caller says so to the person.
 */
export async function disarmRecords(store, entries) {
  const stuck = await Promise.all(
    entries.map(async ({ key, etag, record }) => {
      if (await deleteWithLegacyFallback(store, key).then(() => true, () => false)) return 0;
      try {
        const put = await store.put(key, JSON.stringify({ ...record, texting: false }), etag ? { onlyIf: { etagMatches: etag } } : undefined);
        if (put) return 0;
      } catch {
        // counted below
      }
      return 1;
    }),
  );
  return stuck.reduce((sum, count) => sum + count, 0);
}

/** What Tex is called as a client (`TEXTS_CLIENT_NAME` and its old name in `apps/convex/functions/textLinks.ts`). */
const TEXTS_CLIENTS = new Set(["Tex", "Texts (iMessage)"]);

/**
 * Whether a record was asked by text: answered by text and never in the app.
 * Records from before `asked_by_text` are known by the client that asked,
 * except the vault's two, which Tex too raises for the app: a key's first use
 * (`vault/asks.js`) and the payment ask of a card saved in a workspace other
 * than the turn's own (`vault/pay.js`). Counted as texted, that payment was
 * hidden from the app and its yes refused, so nothing could answer it.
 */
export function askedByText(record) {
  if (record?.asked_by_text === true || (record?.kind === "vault_pay" && record.texting === true)) return true;
  return TEXTS_CLIENTS.has(record?.actor?.client) && record?.kind !== "vault_use" && record?.kind !== "vault_pay";
}

/**
 * Arm these records for a texted yes, once the ask naming them is known to
 * go out whole (`textedAsk`). They are raised unarmed, so an ask that is never
 * sent leaves nothing a yes can reach even when withdrawing it fails. Throws
 * when one cannot be armed.
 */
export async function armForText(store, { userId, ids, chat = null, shown = null, now = Date.now() }) {
  const wanted = new Set(ids);
  const found = (await listPending(store, { userId, now })).filter(({ record }) => wanted.has(record.id));
  if (found.length !== wanted.size) throw new Error("an ask is no longer waiting");
  /*
    Only this ask line is left armed. `settleByText` releases every armed
    record on one bare yes, because "the ask line named all of them" — true
    while one turn ran at a time, since the person's next text disarmed what
    came before it (`agent/textedSettle.js`). A background job's turn
    (`agent/background.js`) is not their text and never runs that, so without
    this its ask would arm beside the chat's and one yes would answer both.
    The earlier ask is still theirs to answer in the app; it just stops being
    a thing a bare yes reaches, which is the rule their own next text applies.
  */
  const stale = (await listPending(store, { userId, texting: true, chat: EVERY_CHAT, now })).filter(
    // A group chat's payment question answers only to a yes said there, so an ask in another chat leaves it (`isGroupPayAsk`).
    ({ record }) => !wanted.has(record.id) && !(isGroupPayAsk(record) && chatOfAsk(record) !== chat),
  );
  if (stale.length > 0 && (await disarmRecords(store, stale)) > 0) throw new Error("an earlier ask could not be cleared");
  // The caller withdraws on failure, so no put may still be in flight.
  const results = await Promise.allSettled(found.map((entry) => rearmForText(store, entry, true, now, chat, shown)));
  if (results.some((result) => result.status === "rejected")) throw new Error("an ask could not be armed");
}

/** Drop asks by id for this person: a turn that failed before it could tell them. */
export async function withdrawPending(store, { userId, ids, now = Date.now() }) {
  const wanted = new Set(ids);
  if (wanted.size === 0) return;
  const pending = await listPending(store, { userId, now });
  await Promise.all(pending.filter(({ record }) => wanted.has(record.id)).map(({ key }) => deleteWithLegacyFallback(store, key).catch(() => {})));
}

/**
 * The result a person already released for exactly this call, by this person
 * and for the client that asked, consumed on the way out; or null. Another
 * client of the same person making the identical call is a different asker
 * (it may be the one a planted instruction is driving) and is held afresh.
 */
export async function takeDone(store, { name, args, userId, clientId = null, now = Date.now() }) {
  const key = callKey(name, args);
  for (const { key: objectKey, record } of await readAll(store, DONE_PREFIX)) {
    if (expired(record, now)) {
      await deleteWithLegacyFallback(store, objectKey).catch(() => {});
      continue;
    }
    if (record.key !== key || record.actor?.userId !== userId) continue;
    if ((record.actor?.clientId ?? null) !== (clientId ?? null)) continue;
    await deleteWithLegacyFallback(store, objectKey).catch(() => {});
    return record.result ?? null;
  }
  return null;
}

/**
 * Settle one pending approval for this person: `approve` runs it through
 * `run(record)` and keeps the result for the asking client; `deny` drops it.
 * `check(record)` runs before the question is taken: what it answers, when it
 * is not null, is returned as it is and the question goes on waiting.
 */
export async function settlePending(store, id, { userId, action, run, check = null, inApp = false, actorScope = "private", now = Date.now() }) {
  if (action !== "approve" && action !== "deny") return { status: "invalid" };
  const live = await listPending(store, { userId, now });
  const found = live.find(({ record }) => record.id === id);
  if (!found) return { status: "not_found" };
  const { key, etag, record } = found;
  const refused = check === null ? null : await check(record);
  if (refused !== null) return refused;
  // `inApp`: an answer given in the app. Checked on the version claimed below, so a question texted meanwhile stays the text's.
  if (inApp && askedByText(record)) return { status: "not_found" };
  // The first answer has it: claimed by a write on condition of the version read, before anything else happens. A claim
  // also reads as expired and unarmed, so a release that does not know `claimed` treats it as closed too. A write that
  // throws answers nothing, and nothing runs.
  if (!etag) return { status: "not_found" };
  const claimed = await store.put(key, JSON.stringify({ ...record, claimed: true, expires_at: 0, texting: false }), { onlyIf: { etagMatches: etag } });
  if (!claimed) return { status: "not_found" };
  // Then off the queue. One left behind is still closed, and the next listing clears it (`readAll`).
  await deleteWithLegacyFallback(store, key).catch(() => {});
  await recordChange(store, action === "approve" ? "approve_action" : "deny_action", actorScope, [], {
    approval_id: record.id,
    tool: record.tool,
    client_id: record.actor?.clientId ?? null,
    team_visible: false,
  }).catch(() => {});
  // A held email's check, settled, is written in the chat's ledger by Tex, which keeps it (`agent/workEntries.js` `settledMail`).
  if (action === "deny") return { status: "denied", record };
  // The record is already off the queue, so a call that throws must still
  // leave the person an answer: a failed replay is kept as a failed result,
  // never as an approval that silently did nothing.
  let result;
  try {
    result = await run(record);
  } catch {
    result = toolError("That could not be done just now. Ask again and it will be held for you afresh.");
  }
  const done = {
    id: record.id,
    key: record.key,
    tool: record.tool,
    actor: { userId: record.actor?.userId ?? null, clientId: record.actor?.clientId ?? null },
    result,
    created_at: now,
    expires_at: now + DONE_TTL_MS,
  };
  await store.put(`${DONE_PREFIX}${timestampSlug(new Date(now))}-${record.id}.json`, JSON.stringify(done));
  return { status: "approved", record, result };
}

/** The pending record itself, by id, for this person. */
export async function pendingById(store, id, { userId, now = Date.now(), onExpired = null }) {
  const live = await listPending(store, { userId, now, onExpired });
  return live.find(({ record }) => record.id === id)?.record ?? null;
}

/**
 * Replay a held call as the person who approved it, with that person's own
 * authority — their yes in their own app or on their own phone is at least
 * the consent a client's grant recorded — marked approved for the gate, and
 * with the audit actor set to the client that asked, since the write is that
 * client's with the person's yes on it. The record keeps the asking grant's
 * tier and scopes for the trail. `work(session)` runs the call; the store's
 * actor is restored afterwards whatever happened.
 */
export async function replayAsAsked(store, session, record, work) {
  const approver = Object.create(session, { accessToken: { value: session.accessToken } });
  approver.egress = { approved: true };
  const asked = store.actor;
  if (asked && record.actor?.clientId) {
    store.actor = { ...asked, clientId: record.actor.clientId, client: record.actor.client ?? asked.client };
  }
  try {
    return await work(approver);
  } finally {
    store.actor = asked;
  }
}

/** Which of these asks were settled approved within the hour a result is kept (`DONE_TTL_MS`): the app chat's card says Sent. */
export async function settledApprovedIds(store, ids) {
  const keys = await listAllKeysWithLegacy(store, DONE_PREFIX);
  return new Set(ids.filter((id) => keys.some(({ key }) => key.endsWith(`-${id}.json`))));
}

/** The in-app card's edit of a held email's body (`heldEdit.js`), loaded on use: it reads the email gate, which reads this file. */
export async function reviseHeldEmail(store, id, options) {
  const { reviseHeldEmail: revise } = await import("./heldEdit.js");
  return await revise(store, id, options);
}
