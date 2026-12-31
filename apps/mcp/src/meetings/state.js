/**
 * A meeting before it is a note: where an in-flight session lives, and why it
 * lives there.
 *
 * A session accumulates for the length of a meeting — forty minutes of
 * transcript arriving in batches from a phone that may lose signal twice — and
 * only becomes Markdown when a client finalizes it. That intermediate state has
 * to be somewhere, and there were three candidates:
 *
 *  - **The control plane.** Refused by the first non-negotiable. Convex holds
 *    accounts, workspaces, bindings, grants and audit, and *never note
 *    content* — and a transcript is note content in the strongest sense
 *    available: it is the meeting, verbatim, before anyone has summarised it.
 *    Parking it there for the duration of a meeting would put the customer's
 *    own words in the one place they neither own nor can revoke us out of, and
 *    "only for forty minutes" is not a property of storage, it is a hope.
 *  - **A Durable Object, KV, or anything else Worker-side.** The same objection
 *    one layer down: it is our storage, not theirs. A session interrupted by a
 *    deploy or an eviction strands somebody's meeting somewhere they cannot
 *    reach with their own credentials, which is exactly the arrangement this
 *    product exists to end. It also invents a second consistency story for
 *    content whose only durable home is the bucket anyway.
 *  - **The customer's own bucket, under a dot-prefixed plumbing key.** Chosen.
 *
 * So an in-flight session is one JSON object at `.context/meetings/sessions/<id>.json`
 * in the customer's bucket, and it is the folded `MeetingSession` the shared
 * reducer produces — not a log, and not a second shape. Four properties come
 * with that, and each is the reason it is not somewhere more convenient:
 *
 *  - **Nothing is ever stranded outside the bucket.** Every byte a client sends
 *    lands in storage the customer owns, on the request that sent it. Revoke
 *    our credential mid-meeting and the transcript so far is still theirs, in a
 *    plain JSON file they can read.
 *  - **It is reconstructible.** The record is the whole session — metadata, the
 *    human's Markdown, every segment merged by id, and the reducer's own
 *    `appliedAt`/`recordingSince` — so any gateway isolate, in any region,
 *    after any deploy, picks a meeting up by reading one key. The gateway is
 *    the thing that holds the fold *between* requests, which is why those two
 *    derived fields are persisted rather than dropped as internal.
 *  - **It is not note surface.** `isPlumbing` in `index.js` refuses every
 *    dot-prefixed segment at every scope, personal included, so an in-flight
 *    session is invisible to `read_note`, `list_notes` and search until it is
 *    finalized into a real note whose visibility `privacy.md` decides. The
 *    precedent is `.context/integrations/granola/events/pending/`, which already accumulates
 *    in-flight ingestion state in the bucket for exactly this reason.
 *  - **Tenancy is structural.** The store this module is handed is the one
 *    `storeForSession` built for one workspace, so a session id is reachable
 *    only from the bucket it was written into. Workspace B asking for
 *    workspace A's id is not refused by a check that could be forgotten — it
 *    reads B's bucket, finds nothing, and gets the answer a never-issued id
 *    gets.
 *
 * ## What finalize leaves behind
 *
 * On finalize the record is replaced by a completion receipt: state, title,
 * times, attendee names, the note path and its etag — and **no transcript, no
 * notes and no summary**. The note is canonical; a `.meetings/` copy of the
 * same words would be a permanent second copy of note content in the customer's
 * bucket, synced down to every Obsidian vault and paid for by them, which is
 * the write-amplification argument that removed `.history/`. The receipt is
 * what makes finalize idempotent forever.
 *
 * `list_meetings` does not read receipts at all: the notes are canonical and
 * `isMeetingNotePath` finds them, so there is no second index to drift.
 */

import { isMeetingId } from "../../../../packages/meetings/src/protocol.js";
import { LIMITS, MeetingRefusal, sessionScopeOf, canSeeSession, sessionNotFound } from "../../../../packages/meetings/server/sessions.js";
import { MEETING_PREFIX, legacyStorageKey } from "../../../../packages/shared/src/storageLayout.cjs";
import { getWithLegacyFallback, objectExists } from "../storageLayout.js";

export {
  LIMITS,
  MeetingRefusal,
  invalid,
  sessionScopeOf,
  canSeeSession,
  sessionNotFound,
  fold,
  foldLog,
  openSession,
  assertEventWithinLimits,
  assertSegmentsWithinLimits,
  assertSegmentsAddressed,
  countUnusable,
  assertSessionWithinLimits,
  completionReceipt,
  sessionSummary,
} from "../../../../packages/meetings/server/sessions.js";

/** In-flight sessions and completion receipts. Dot-prefixed, so never a note. */
export { MEETING_PREFIX };

export function sessionKey(id) {
  return `${MEETING_PREFIX}${id}.json`;
}

/* -------------------------------- storage --------------------------------- */

/**
 * Whether a write to this bucket can be made conflict-safe at all.
 *
 * R2 and AWS S3 honour a conditional put; B2 and Wasabi accept the header and
 * ignore it, which is why the capability is probed at connect time and why the
 * answer is read off the store rather than assumed. Every ack carries it, so a
 * client on a backend that cannot do it is *told* rather than quietly given
 * last-writer-wins. That is the whole of degrading honestly: the guarantee is
 * not silently dropped, it is reported absent.
 */
export function conflictSafeWrites(store) {
  return store?.capabilities?.conditionalWrite === true;
}

/**
 * The record as it is stored, before anyone asks whether this caller may see it.
 *
 * Not exported: reading a session without the tier is exactly the mistake this
 * whole seam exists to prevent, and the two callers below are the two that have
 * a reason to — one to withhold it, one to refuse to write over it.
 */
async function readRecord(store, id) {
  const object = await getWithLegacyFallback(store, sessionKey(id));
  if (!object) return null;
  let record;
  try {
    record = JSON.parse(await object.text());
  } catch {
    // A record somebody edited by hand into something unparseable. It is in
    // their bucket and it is theirs; refusing is the only answer that does not
    // overwrite whatever they were trying to keep.
    throw new MeetingRefusal(409, "conflict", "this session record could not be read");
  }
  if (!record || typeof record !== "object" || record.id !== id || !isMeetingId(record.id)) {
    throw new MeetingRefusal(409, "conflict", "this session record could not be read");
  }
  record.transcript = Array.isArray(record.transcript) ? record.transcript : [];
  record.attendees = Array.isArray(record.attendees) ? record.attendees : [];
  // A record written before the contract carried flags reads as one with none,
  // rather than as one the reducer cannot fold a `flag` into.
  record.flags = Array.isArray(record.flags) ? record.flags : [];
  record.appliedAt = record.appliedAt && typeof record.appliedAt === "object" ? record.appliedAt : {};
  return { session: record, etag: object.etag };
}

/**
 * One session, if this caller's tier may see it.
 *
 * A record it may not see is `null` — the same answer as one that is not there,
 * so a team connection cannot tell a private meeting from a meeting that was
 * never recorded.
 */
export async function readSession(store, id, tier) {
  const record = await readRecord(store, id);
  if (!record) return null;
  if (canSeeSession(record.session, tier)) return record;
  /*
    **THE TWO NULLS MUST COST THE SAME, NOT ONLY LOOK THE SAME.**

    `sessionNotFound` is spelled once so the words cannot diverge, and a check
    compares them byte for byte. Neither closes the channel a caller MEASURES:
    `readRecord` reads through `getWithLegacyFallback`, whose fallback runs
    only when the first read MISSES — so a record that is here cost one round
    trip and one that never existed cost two. Byte-identical refusals a round
    trip apart are still two answers, and the cheap one means "it is here and
    not yours". Measured at 1 against 2 before this line.

    So the trip the miss would have spent is spent here. `objectExists` rather
    than a second `get`: `S3Store.get` buffers the
    whole object before any caller asks for text, and this is a record the
    caller may not read. The residue is stated rather than hidden — the miss
    path's second trip is a `get` that 404s and this one is a HEAD, which are
    the same shape and the same round trip, not the same request.
  */
  await objectExists(store, legacyStorageKey(sessionKey(id)) || sessionKey(id), { metadataOnly: true });
  return null;
}

/**
 * Write a session record back, guarding the read it was derived from.
 *
 * Returns `false` when a conditional write was lost — a phone and a watch, or
 * two retries of one batch, racing on the same session. The caller re-reads and
 * re-folds rather than retrying blind: the merge is by segment id, so a re-fold
 * after a lost race is the same answer plus whatever the other writer added.
 */
export async function writeSession(store, session, etag) {
  /*
    No record reaches the bucket without a tier.

    `updateSession` stamps what it writes, but it is **not** the only writer:
    `finalizeSession` calls this directly with a `completionReceipt`, and that
    receipt is a fresh object literal that once dropped the stamp — which made
    every finished meeting read as private and locked a team connection out of
    its own. Stating the rule in a comment is what failed the first time, so it
    is a refusal now: a future writer that forgets the stamp fails loudly here
    instead of quietly downgrading a meeting's tier.
  */
  if (session?.scope !== "private" && session?.scope !== "team") {
    throw new Error("a meeting session must carry the tier that created it");
  }
  const body = JSON.stringify({ ...session, updatedAt: new Date().toISOString() });
  /*
    The header goes out whenever there is an etag to send, and is deliberately
    **not** gated on the probed capability.

    `withProbedCapabilities` lowers a store to the answer its binding was probed
    for, and the control plane starts every binding at `false` until a probe
    turns it on — so gating here would take conditional writes off every bucket
    that has not been probed yet, including the ones that honour `If-Match`
    perfectly well. That is not the safe direction: without the header a lost
    race is not reported as `false`, `updateSession`'s retry never fires, and
    the writer holding a stale read overwrites the other one silently. Losing
    words is the one failure this module may not have.

    Sending it costs nothing where it is not honoured — B2 and Wasabi accept the
    header and write anyway, which is exactly the behaviour that made a probe
    necessary in the first place. So the probed answer decides what the ack
    *claims* (`conflictSafe`), and never whether the guard is attempted.
  */
  if (etag) {
    const key = sessionKey(session.id);
    const current = await store.get(key);
    const put = await store.put(
      key,
      body,
      current ? { onlyIf: { etagMatches: etag } } : { onlyIf: { absent: true } },
    );
    return put ? put.etag : false;
  }
  const put = await store.put(sessionKey(session.id), body);
  return put ? put.etag : false;
}

/**
 * Read, fold, write, and retry a lost race a bounded number of times.
 *
 * `mutate` receives the current session (or `null` when there is none) and
 * returns the next one, or `null` to write nothing. It runs again from a fresh
 * read on every attempt, so it must not close over anything the previous read
 * produced.
 */
export async function updateSession(store, id, mutate, tier, { attempts = 4 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const existing = await readRecord(store, id);
    /*
      A record this caller may not see is refused, never written over.

      `readSession` answers "hidden" as "absent", which is right for a read and
      catastrophic for a write: the mutator would take `null` for "no such
      session", build a fresh one, and `writeSession` would put it with a null
      etag — an unconditional overwrite that destroys the owner's in-flight
      meeting, transcript and all. Refusing costs one bit to a caller who
      already holds a 100-bit id they could not have listed; overwriting costs
      the meeting.
    */
    if (existing && !canSeeSession(existing.session, tier)) throw sessionNotFound();
    const current = existing;
    const next = await mutate(current ? current.session : null);
    if (next === null) return null;
    /*
      Stamped here rather than at `openSession`, because `createSession` builds
      a fresh object and would drop it.

      This is **not** the only write path, and an earlier version of this
      comment claimed it was — `finalizeSession` writes a `completionReceipt`
      through `writeSession` directly, and that receipt dropped the stamp,
      which is exactly the failure the sentence had ruled out in prose. The
      receipt carries it now, and `writeSession` refuses a record without one,
      so the invariant is enforced where it can be checked rather than asserted
      where it cannot.

      An existing stamp wins over the caller's tier, so a team connection
      writing to a session cannot relabel a private one — it cannot reach one
      either, and neither rule is load-bearing alone.
    */
    const stamped = { ...next, scope: current ? sessionScopeOf(current.session) : tier === "team" ? "team" : "private" };
    const etag = await writeSession(store, stamped, current ? current.etag : null);
    if (etag !== false) return { session: stamped, etag };
  }
  throw new MeetingRefusal(409, "conflict", "this session changed while you were writing to it");
}

/**
 * Recent sessions in this context, newest first.
 *
 * Bounded twice: the listing, and the number of records read to sort it.
 * Session ids are random, so key order says nothing about time and the records
 * have to be read — one subrequest each, which is why this is capped well below
 * what a busy context could hold. It answers "what has my device sent", which
 * is a client question; `list_meetings` answers the AI client's question from
 * the notes themselves.
 *
 * **The page is selected before the tier filter, not after.** Candidates are
 * ordered and sliced to `wanted`, and only then are the records read and the
 * ones this caller may not see dropped — so a team connection can get a short
 * or empty page while team meetings sit further down, with nothing on the wire
 * saying so. That is deliberate: filtering first would mean reading every
 * record in the prefix to find enough visible ones, which is an unbounded
 * number of subrequests inside an invocation that has a ceiling. It is not a
 * bug to be fixed by paging past the filter; if it ever needs to be exact, it
 * needs a cursor the caller can carry, not a bigger scan.
 */
export async function listSessions(store, limit, tier) {
  const wanted = Math.min(Math.max(1, limit || 20), LIMITS.listLimit);
  const keys = [];
  const prefixes = [MEETING_PREFIX, legacyStorageKey(MEETING_PREFIX)].filter(Boolean);
  const seen = new Set();
  for (const prefix of prefixes) {
    let cursor;
    do {
      const page = await store.list({ prefix, cursor });
      for (const object of page.objects) {
        const key = `${MEETING_PREFIX}${object.key.slice(prefix.length)}`;
        if (key.endsWith(".json") && !seen.has(key)) {
          keys.push({ key, uploaded: object.uploaded });
          seen.add(key);
        }
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor && keys.length < LIMITS.listScan);
    if (keys.length >= LIMITS.listScan) break;
  }

  /*
    Session ids are random, so key order says nothing about time and the records
    themselves have to be read — one subrequest each, inside an invocation with
    a subrequest ceiling. So the *listing* orders the candidates by when they
    were last written, which costs nothing and is already in hand, and only the
    page being returned is read. Each record's own `startedAt` then orders the
    answer, because "when the meeting was" and "when the phone last synced" are
    different questions and the client asked the first.
  */
  keys.sort((a, b) => Number(b.uploaded || 0) - Number(a.uploaded || 0));
  const page = keys.slice(0, wanted);

  const records = [];
  for (let start = 0; start < page.length; start += 20) {
    const objects = await Promise.all(
      page.slice(start, start + 20).map(({ key }) => getWithLegacyFallback(store, key)),
    );
    for (const object of objects) {
      if (!object) continue;
      try {
        const record = JSON.parse(await object.text());
        if (record && typeof record === "object" && isMeetingId(record.id) && canSeeSession(record, tier)) {
          records.push(record);
        }
      } catch {
        // One unreadable record does not take the listing down with it.
      }
    }
  }
  records.sort((a, b) => String(b.startedAt || "").localeCompare(String(a.startedAt || "")));
  /*
    `scanned` counts what this caller may see, not how many keys the prefix
    holds. Reporting the raw scan width would hand a team connection an exact
    count of the private meetings it was just filtered out of — the disclosure
    the filter exists to prevent, arriving as a number instead of a list.
  */
  return { records, scanned: records.length };
}
