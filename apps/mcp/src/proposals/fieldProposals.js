/**
 * Agent proposals: a project's rank, owner, status or area, changed by an agent and held for a person
 * (`projects/projects-page-redesign/agent-proposals.md`, signed off by Steve Jobs 2026-12-05;
 * `docs/decisions/gateway-protocol/agent-proposals.md`).
 *
 * One record per pending edit, kept beside the notes in the workspace's own store under
 * `.context/proposals/fields/`: never in the note's body, so the note stays plain Markdown, and carried by every copy
 * of the workspace's keys (the backup written behind, the export). A record holds the note's path, the one field, the
 * value proposed and the value it had, who proposed it, and its state. It never holds note text.
 *
 * The rules this file keeps, whoever calls it:
 *
 *  - **One pending edit per note and field.** A second proposal for the same field replaces the first (the newest
 *    wins), keeping its id, so the row shows one ask.
 *  - **Only the agent that proposed it withdraws it**, matched by its grant, never by a name it gives.
 *  - **Only a person settles one.** `settleProposal` is handed a `person` the caller has already proven (the app's own
 *    client, `http/proposals.js`); there is no tool that reaches it, and it refuses an actor that is not the console.
 *  - **Fourteen days, then "No answer".** A pending edit past its expiry is declined with that reason the next time
 *    the list is read, and a settled one is dropped fourteen days after it was settled.
 */

import { listAllKeys } from "../notes/storage.js";

export const PROPOSALS_PREFIX = ".context/proposals/fields/";
/** The fields a proposal holds: what the Projects page ranks and groups by. */
export const PROPOSED_FIELDS = Object.freeze(["priority", "owner", "status", "area"]);
export const PROPOSAL_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** How long a settled proposal is kept for its agent to read, after it was settled. */
export const SETTLED_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
/** Most pending proposals one workspace holds; past it a new one is refused and the write says so. */
export const PENDING_CAP = 200;
export const NO_ANSWER = "No answer";
/** The reason kept on a proposal another agent's newer one for the same field took the place of. */
export const REPLACED = "Replaced by another agent's proposal";
/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`): the app a person signs in to. */
export const CONSOLE_CLIENT_ID = "context_console";

const ID = /^p_[a-z0-9]{12}$/;
const REASON_CAP = 500;

const keyOf = (id) => `${PROPOSALS_PREFIX}${id}.json`;

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `p_${[...bytes].map((byte) => "abcdefghijklmnopqrstuvwxyz0123456789"[byte % 36]).join("")}`;
}

/** Whether `id` is shaped like a proposal's id: anything else is never looked up. */
export const isProposalId = (id) => typeof id === "string" && ID.test(id);

/**
 * Who proposed, from the authenticated actor: ids and display names only. The grant is what withdraws it later; a
 * call with no grant is matched by its person and client together.
 */
export function proposerOf(actor, shown = null) {
  const text = (value) => (typeof value === "string" && value !== "" ? value : null);
  return {
    userId: text(actor?.userId),
    clientId: text(actor?.clientId),
    grantId: text(actor?.grantId),
    client: text(actor?.clientName) ?? text(actor?.client),
    // The bot the write is shown as (`live/activityBot.js` `writerActor`), for the row's "Hermes proposes" and for the
    // decline's mail. Display only: it decides nothing here.
    name: text(shown?.name),
    bot: text(shown?.bot),
  };
}

function sameProposer(record, actor) {
  const who = record?.proposer ?? {};
  const grantId = typeof actor?.grantId === "string" && actor.grantId !== "" ? actor.grantId : null;
  if (who.grantId !== null && who.grantId !== undefined) return grantId === who.grantId;
  return grantId === null && who.userId !== null && who.userId === actor?.userId && who.clientId === actor?.clientId;
}

async function readRecord(store, key) {
  try {
    const object = await store.get(key);
    if (!object) return null;
    const record = JSON.parse(await object.text());
    return record && typeof record === "object" && isProposalId(record.id) ? { key, etag: object.etag, record } : null;
  } catch {
    // A record that cannot be read is one nobody can answer; it is skipped, never guessed at.
    return null;
  }
}

/** Every record, read side by side. Expiry is applied by `listProposals`, not here. */
async function readAll(store) {
  const keys = await listAllKeys(store, PROPOSALS_PREFIX);
  const read = await Promise.all(keys.map(({ key }) => readRecord(store, key)));
  return read.filter((entry) => entry !== null);
}

/** Puts the record back only if it is still the version read: a settle or a newer proposal that landed first wins. */
async function writeIfSame(store, entry, record) {
  const written = await store.put(entry.key, JSON.stringify(record), entry.etag ? { onlyIf: { etagMatches: entry.etag } } : undefined);
  return written ? record : null;
}

/** Ages records as of `now`: a pending one past its expiry is declined "No answer"; a long-settled one is dropped. */
async function aged(store, entries, now) {
  const kept = [];
  for (const entry of entries) {
    const { record } = entry;
    if (record.state === "pending" && typeof record.expires_at === "number" && record.expires_at <= now) {
      const declined = { ...record, state: "declined", reason: NO_ANSWER, settled_at: now, settled_by: null };
      const written = await writeIfSame(store, entry, declined).catch(() => null);
      kept.push({ ...entry, record: written ?? declined });
      continue;
    }
    if (record.state !== "pending" && typeof record.settled_at === "number" && record.settled_at + SETTLED_KEEP_MS <= now) {
      await store.delete(entry.key).catch(() => null);
      continue;
    }
    kept.push(entry);
  }
  return kept;
}

/**
 * The workspace's proposals as of `now`, newest first, aged (see the file's comment). `path` narrows to one note,
 * `folder` to the notes under one folder, `proposer` to one agent's own (by its grant), `state` to one state.
 */
export async function listProposals(store, { now = Date.now(), path = null, folder = null, proposer = null, state = null } = {}) {
  const entries = await aged(store, await readAll(store), now);
  const prefix = typeof folder === "string" && folder !== "" ? `${folder.replace(/\/+$/, "")}/` : null;
  return entries
    .map(({ record }) => record)
    .filter((record) => path === null || record.path === path)
    .filter((record) => prefix === null || record.path.startsWith(prefix))
    .filter((record) => proposer === null || sameProposer(record, proposer))
    .filter((record) => state === null || record.state === state)
    .sort((a, b) => (b.updated_at ?? b.created_at) - (a.updated_at ?? a.created_at));
}

/**
 * Holds one field's change for a person. `value` and `from` are as the note's front matter reads them (a word, a list
 * of words, or null for none). Answers `{ ok: true, record, replaced }`, or `{ ok: false, why: "full" }` when the
 * workspace already holds `PENDING_CAP` pending edits. A second proposal for the same note and field replaces the
 * first and keeps its id (`replaced: true`).
 */
export async function proposeField(store, { path, field, value, from, proposer, now = Date.now() }) {
  if (!PROPOSED_FIELDS.includes(field)) throw new TypeError(`not a proposed field: ${field}`);
  const entries = await aged(store, await readAll(store), now);
  const pending = entries.filter(({ record }) => record.state === "pending");
  const same = pending.find(({ record }) => record.path === path && record.field === field);
  if (same && !sameProposer(same.record, proposer)) {
    // Another agent's proposal for the same field: theirs is answered as replaced, and this one gets its own id, so an
    // agent never holds, reads or withdraws an id another agent was given.
    await writeIfSame(store, same, { ...same.record, state: "declined", reason: REPLACED, settled_at: now, settled_by: null, updated_at: now });
  } else if (same) {
    const record = { ...same.record, value, proposer, updated_at: now, expires_at: now + PROPOSAL_TTL_MS };
    // `from` stays the value the note had when the first proposal was made: the note has not changed since.
    const written = await writeIfSame(store, same, record);
    if (written) return { ok: true, record: written, replaced: true };
    // Settled or replaced while this read it: fall through and make a new one.
  }
  if (pending.length >= PENDING_CAP) return { ok: false, why: "full" };
  const record = {
    id: newId(),
    path,
    field,
    value,
    from,
    state: "pending",
    proposer,
    created_at: now,
    updated_at: now,
    expires_at: now + PROPOSAL_TTL_MS,
  };
  await store.put(keyOf(record.id), JSON.stringify(record), { onlyIf: { absent: true } });
  return { ok: true, record, replaced: false };
}

/**
 * The agent's own proposal taken back. `{ ok: true, record }`, or `{ ok: false, why }`: `not_found` (no such id, or
 * not this agent's: the same answer, so an agent learns nothing of another's), `settled` (a person already answered
 * it), `conflict`.
 */
export async function withdrawProposal(store, id, { actor, now = Date.now() }) {
  if (!isProposalId(id)) return { ok: false, why: "not_found" };
  const entry = await readRecord(store, keyOf(id));
  if (entry === null || !sameProposer(entry.record, actor)) return { ok: false, why: "not_found" };
  const [current] = await aged(store, [entry], now);
  if (current === undefined) return { ok: false, why: "not_found" };
  if (current.record.state !== "pending") return { ok: false, why: "settled", record: current.record };
  const record = { ...current.record, state: "withdrawn", settled_at: now, settled_by: null };
  const written = await writeIfSame(store, current, record);
  return written ? { ok: true, record: written } : { ok: false, why: "conflict" };
}

/**
 * A person's answer: `approve` or `decline` (with an optional reason). `person` is `{ userId, clientId }` from a
 * session the caller has already checked; anything but the console's own client is refused here too, so a future
 * caller that forgets the check still cannot let an agent approve. Approving does not write the note: the app writes
 * the field through its ordinary path (with its `ranked-by` stamps and Undo) and this marks the ask answered.
 * `{ ok: true, record }`, or `{ ok: false, why }`: `not_person`, `not_found`, `settled`, `conflict`.
 */
export async function settleProposal(store, id, { action, reason = null, person, now = Date.now() }) {
  if (person?.clientId !== CONSOLE_CLIENT_ID || typeof person?.userId !== "string" || person.userId === "") return { ok: false, why: "not_person" };
  if (action !== "approve" && action !== "decline") throw new TypeError("action is approve or decline");
  if (!isProposalId(id)) return { ok: false, why: "not_found" };
  const entry = await readRecord(store, keyOf(id));
  if (entry === null) return { ok: false, why: "not_found" };
  const [current] = await aged(store, [entry], now);
  if (current === undefined) return { ok: false, why: "not_found" };
  if (current.record.state !== "pending") return { ok: false, why: "settled", record: current.record };
  const said = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim().slice(0, REASON_CAP) : "";
  const record = {
    ...current.record,
    state: action === "approve" ? "approved" : "declined",
    ...(action === "decline" && said !== "" ? { reason: said } : {}),
    settled_at: now,
    settled_by: person.userId,
  };
  const written = await writeIfSame(store, current, record);
  return written ? { ok: true, record: written } : { ok: false, why: "conflict" };
}

/** One proposal as an agent or the app is shown it: no ids of people, only the name it was proposed as. */
export function shownProposal(record) {
  return {
    id: record.id,
    path: record.path,
    field: record.field,
    value: record.value,
    from: record.from,
    state: record.state,
    by: record.proposer?.name ?? record.proposer?.client ?? null,
    created_at: record.created_at,
    updated_at: record.updated_at ?? record.created_at,
    expires_at: record.expires_at,
    ...(typeof record.reason === "string" ? { reason: record.reason } : {}),
    ...(typeof record.settled_at === "number" ? { settled_at: record.settled_at } : {}),
  };
}
