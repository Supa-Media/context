/**
 * Meeting ingestion: the routes a phone, a desktop app and (soon) a watch send
 * a meeting to, and the one place a meeting becomes a note in the customer's
 * own bucket.
 *
 * `packages/meetings/src/protocol.js` is the contract and this file implements
 * it rather than restating it: the routes come from `ROUTES`, the error codes
 * from `ERRORS`, the legal state moves from `MEETING_TRANSITIONS` by way of the
 * shared reducer, and the Markdown from `renderMeetingNote`. Nothing here
 * decides what a meeting *is*.
 *
 * ## Idempotency, end to end
 *
 * Every route is safe to send twice, because every client will:
 *
 *  - **the session** upserts by id, and re-sending metadata folds to the same
 *    record;
 *  - **segments** merge by client-generated segment id, so a phone that lost
 *    signal and re-sends everything it buffered does not duplicate a word;
 *  - **notes** replace, because that text is the human's and last write wins;
 *  - **finalize** on an already-complete session answers with the note path it
 *    already wrote and never writes a second note.
 *
 * The fold itself is `applyEvent`'s, which drops an event no newer than the one
 * it already applied — so a reconnecting client may replay its whole log in
 * `events` and land exactly where it was.
 *
 * ## What a refusal says, and what it must never say
 *
 * A session id from another workspace, an id that never existed, and an id its
 * owner deleted are **one answer**: `404` with `meeting_forbidden`. That is not
 * a rule someone has to remember — it is one code path. The storage this
 * is given was built by `storeForSession` for exactly one workspace, so a
 * session id is only ever reachable from the bucket it was written into, and
 * the gateway could not distinguish the three cases if it wanted to. Answering
 * `403` where `404` belongs would turn the route into an existence oracle over
 * every id anybody has ever recorded.
 *
 * Scope is checked before any lookup, so "you cannot write here" is decided
 * without reading anything and therefore discloses nothing either.
 */

import { ERRORS, ROUTES, isMeetingId } from "../src/protocol.js";
import { MeetingRefusal, assertEventWithinLimits, assertSegmentsAddressed, assertSegmentsWithinLimits, assertSessionWithinLimits, countUnusable, fold, foldLog, invalid, openSession, sessionSummary } from "./sessions.js";
import { ack, foldMetadata, json, notFound, notesFrom, readJsonBody, refusal } from "./wire.js";
import { finalizeSession } from "./finalize.js";

const BASE = ROUTES.sessions;

/**
 * The sub-route names, read off the contract rather than spelled again here.
 *
 * `ROUTES.segments("<id>")` is the only statement of what that path looks like;
 * taking the suffix from it means a rename in `protocol.js` moves this route
 * with it instead of leaving two spellings that agree until they do not. The
 * part that is cut off is `ROUTES.session("id")` — the contract's own spelling
 * of "one session" — so the collection, one session and its sub-routes cannot
 * drift from each other here either.
 */
function suffixOf(route) {
  return route("id").slice(ROUTES.session("id").length);
}

const SUB_ROUTES = new Map([
  [suffixOf(ROUTES.segments), "segments"],
  [suffixOf(ROUTES.notes), "notes"],
  [suffixOf(ROUTES.finalize), "finalize"],
  [suffixOf(ROUTES.transcribe), "transcribe"],
]);

/**
 * Does this path address meeting ingestion at all?
 *
 * Exported for the gateway's router, which asks it of the path *after* the workspace
 * selector has come off — so `/@seyi/meetings/sessions` is a meeting path in
 * `@seyi`'s context, and `/meetings/sessions` is one in the caller's own.
 * The router uses it to decide that these routes are guarded on the same
 * `Origin` terms as the MCP transport: they are authenticated, state-changing
 * and reachable from a browser.
 *
 * It used to be asked of the raw pathname instead, because `meetings` was not
 * one of `session.js`'s reserved first segments; it is now, so the selector
 * leaves the path alone by itself.
 */
export function isMeetingPath(path) {
  return path === BASE || path.startsWith(`${BASE}/`);
}

/**
 * Which meeting route this is, or `null`.
 *
 * The method is deliberately not part of the match: a known path reached with
 * the wrong method is a `405` that names the route, not a `404` that pretends
 * it is not there.
 */
export function matchMeetingRoute(path) {
  if (path === BASE) return { kind: "collection", id: null };
  if (!isMeetingPath(path)) return null;
  const rest = path.slice(BASE.length + 1);
  const slash = rest.indexOf("/");
  const id = slash === -1 ? rest : rest.slice(0, slash);
  if (!isMeetingId(id)) return null;
  if (slash === -1) return { kind: "session", id };
  const kind = SUB_ROUTES.get(rest.slice(slash));
  return kind ? { kind, id } : null;
}

/* -------------------------------- handlers -------------------------------- */

/**
 * One meeting request.
 *
 * `host` is Context's side, already bound to who is asking and to the one
 * workspace they asked for (`apps/mcp/src/meetings/ingest.js` builds it), so
 * nothing here holds a store, a tier or a session token:
 *
 *  - `sessions`: `update(id, mutate)`, `read(id)` and `list(limit)`, each at
 *    the caller's own tier, `write(session, etag)`, and `conflictSafe()`. A
 *    meeting is note content before it is a note, so its record answers at the
 *    tier the note will be filed at. `write` checks no tier: give it only a
 *    record that `update` or `read` returned.
 *  - `unclaimedPath(path, id)`: the path, or the next free name beside it.
 *  - `publishNote(note)`: what writing the note means, its visibility and the
 *    audit line, is Context's. This module decides *what* Markdown to write and
 *    where; `note.over(previous)` is that Markdown over the note already there.
 *  - `findNote(session)`: where a finished meeting's note is now, since it may
 *    have been moved. Absent hands back the stored path unchanged.
 *  - `transcribe(request, id)`: the one call that carries sound. Consent, the
 *    budget and the forwarding are all Context's.
 *  - `ownPrivate`: whether this is somebody's own personal workspace, reached
 *    as its owner at the private tier.
 */
export async function serveMeetings(request, path, host) {
  const route = matchMeetingRoute(path);
  if (!route) return json({ error: ERRORS.invalid, error_description: "no such meeting route" }, 404);

  try {
    if (route.kind === "collection") {
      if (request.method === "GET") return await listMeetingSessions(request, host);
      if (request.method === "POST") return await upsertSession(request, host);
      return methodNotAllowed();
    }
    if (route.kind === "session") {
      if (request.method === "GET") {
        return await readOneSession(request, host, route.id);
      }
      return methodNotAllowed();
    }
    if (request.method !== "POST") return methodNotAllowed();
    if (route.kind === "segments") return await appendSegments(request, host, route.id);
    if (route.kind === "notes") return await replaceNotes(request, host, route.id);
    if (route.kind === "transcribe") {
      // The one route whose request carries audio and whose answer is not an `IngestAck`.
      return json(await host.transcribe(request, route.id));
    }
    return await finalizeSession(request, host, route.id);
  } catch (error) {
    if (error instanceof MeetingRefusal) return refusal(error);
    /*
      Everything else is storage. The client keeps its log and retries with
      backoff, which is the correct behaviour for a bucket that is down, a
      credential that stopped working, and a bug in this handler alike — the
      first two because they are true, and the third because dropping a
      meeting on the floor is worse than one retry that also fails.

      The class name is logged and nothing else, the same line
      the router's top-level guard draws: a storage error's message can quote a
      key, and a key is the customer's own note path.
    */
    try {
      console.error("meeting_ingest", error instanceof Error ? String(error.name).slice(0, 64) : typeof error);
    } catch {
      console.error("meeting_ingest", "unknown");
    }
    return refusal(
      new MeetingRefusal(503, "unavailable", "this context's storage did not accept the write; retry with backoff")
    );
  }
}

function methodNotAllowed() {
  return json({ error: ERRORS.invalid, error_description: "that method is not allowed on this route" }, 405);
}

/**
 * `POST /meetings/sessions` — upsert one session.
 *
 * A complete session is not re-opened. The metadata of a finalized meeting
 * lives in its note, which its owner may have edited; folding a phone's stale
 * copy of the title back over it would let a client that reconnected an hour
 * late quietly rewrite a note. It is not an error either — the client is
 * replaying a log it correctly kept — so the ack says `complete` and the note
 * path, and the client stops.
 *
 * An `empty` session is refused the same re-opening for the same reason,
 * `complete`'s own terminal move over again: there is no note for a re-sent
 * title to disagree with, but there is nothing left to fold either, and a
 * client replaying its log past an `empty` finalize should see the answer it
 * already has rather than a session quietly alive again.
 */
async function upsertSession(request, host) {
  const body = await readJsonBody(request);
  if (!isMeetingId(body.id)) throw invalid("id must be a meeting id");

  let observed = null;
  const result = await host.sessions.update(body.id, (current) => {
    observed = current;
    if (current && (current.state === "complete" || current.state === "empty")) return null;
    let next = current ? foldMetadata(current, body) : openSession({ ...body, id: body.id });
    next = foldLog(next, body.events);
    return assertSessionWithinLimits(next);
  });
  return ack(host, result ? result.session : observed);
}

/**
 * `POST /meetings/sessions/:id/segments` — append transcript.
 *
 * Segments on an `idle` or `paused` session are accepted rather than refused:
 * the state machine is the client's business, transcription lags the audio, and
 * refusing a batch because a pause event arrived first would lose the words
 * spoken before it. Segments on a **complete** session are refused, because
 * that meeting is a note now and there is nothing left that would ever write
 * them out — losing them silently is the one outcome worth an error.
 */
async function appendSegments(request, host, id) {
  const body = await readJsonBody(request);
  const segments = Array.isArray(body.segments) ? body.segments : null;
  if (!segments) throw invalid("segments must be an array");
  assertSegmentsWithinLimits(segments);
  /*
    Before the session is even read: a batch minted for another meeting is
    refused on its own contents, so the answer cannot vary with what exists.
    See `assertSegmentsAddressed` for what this is protecting and what it cost
    the evening it was not there.
  */
  assertSegmentsAddressed(id, segments);
  const unusable = countUnusable(segments);

  const result = await host.sessions.update(id, (current) => {
    if (!current) throw notFound();
    if (current.state === "complete") {
      throw invalid("this session is already complete; its transcript is in the note");
    }
    if (current.state === "empty") {
      throw invalid("this session was finalized as empty; start a new meeting instead");
    }
    return assertSessionWithinLimits(fold(current, { type: "segments", segments }));
  });
  return ack(host, result.session, unusable ? { rejected: unusable } : {});
}

/** `POST /meetings/sessions/:id/notes` — replace the human's Markdown. */
async function replaceNotes(request, host, id) {
  const body = await readJsonBody(request);
  const markdown = notesFrom(body);
  if (markdown === null) throw invalid("notes must be a string");
  assertEventWithinLimits({ type: "notes", markdown });

  const result = await host.sessions.update(id, (current) => {
    if (!current) throw notFound();
    if (current.state === "complete") {
      throw invalid("this session is already complete; edit the note instead");
    }
    if (current.state === "empty") {
      throw invalid("this session was finalized as empty; start a new meeting instead");
    }
    return fold(current, { type: "notes", markdown });
  });
  return ack(host, result.session);
}

/**
 * `GET /meetings/sessions/:id`
 *
 * The transcript is omitted unless it is asked for, for the reason
 * `read_meeting` omits it: forty minutes of speech is about forty kilobytes,
 * and a client checking whether its session is still alive should not have to
 * download the meeting to find out. `?transcript=true` includes it.
 *
 * **M1**: `notePath` is resolved fresh rather than handed back as stored — see
 * `resolveMeetingNotePath`'s own header in the gateway's `meetings/notes.js`. This is the one meeting
 * endpoint that answers "where is *this* meeting's note" for a single,
 * specific session, which is what a client polling for its own recording asks
 * and the shape resolution is worth paying for. `listMeetingSessions` below
 * deliberately does not do the same for up to `LIMITS.listLimit` records at
 * once — see its own note.
 */
async function readOneSession(request, host, id) {
  const record = await host.sessions.read(id);
  if (!record) throw notFound();
  const url = new URL(request.url);
  const wanted = url.searchParams.get("transcript");
  const summary = sessionSummary(record.session);
  if (typeof host.findNote === "function" && summary.notePath !== null) {
    summary.notePath = await host.findNote(record.session);
  }
  const body = { session: summary, etag: record.etag };
  if (wanted === "true" || wanted === "1") body.transcript = record.session.transcript;
  return json(body);
}

/**
 * `GET /meetings/sessions` — what this context has recorded, newest first.
 *
 * **Does not resolve `notePath` the way `readOneSession` does.** Each
 * resolution is a search, paid only when the stored path has actually gone
 * missing, and a listing can return up to `LIMITS.listLimit` records — a
 * device polling its own recent sessions would pay a search per stale entry
 * on every poll. `readOneSession` is what a client asks about one specific
 * meeting it is looking at, which is the case worth the cost; a listing's own
 * stale path is corrected the moment that one session is opened.
 */
async function listMeetingSessions(request, host) {
  const url = new URL(request.url);
  const limit = Number(url.searchParams.get("limit") || 20);
  const { records, scanned } = await host.sessions.list(Number.isFinite(limit) ? limit : 20);
  return json({
    sessions: records.map(sessionSummary),
    /**
     * A floor, never a total: the scan is bounded, and it counts only the
     * meetings this connection's tier may see — so it cannot be subtracted
     * from anything to learn how many private ones were filtered out.
     */
    scanned,
  });
}
