/** What every meeting route answers with and reads: the refusals, the ack, the JSON body, and the metadata a body may change. */

import { normalizeProject } from "../src/project.js";
import { ERRORS } from "../src/protocol.js";
import { normalizeFlag, normalizeTranscription } from "../src/session.js";
import { LIMITS, MeetingRefusal, assertEventWithinLimits, fold, invalid, sessionNotFound, sessionSummary } from "./sessions.js";

/* ------------------------------- responses -------------------------------- */

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

/**
 * A refusal on the wire.
 *
 * `code` is a key of `ERRORS` and is mapped here, so this is the only place in
 * the gateway that spells a meeting error string — a typo is a missing key at
 * this line rather than a code no client has ever heard of.
 */
export function refusal(error) {
  const code = ERRORS[error.code];
  if (!code) throw new Error(`unknown meeting error code: ${error.code}`);
  const body = { error: code, error_description: error.description };
  if (Array.isArray(error.scope)) body.scope = error.scope;
  return json(body, error.status);
}

export function notFound() {
  // One answer for another workspace's id, an id that never existed, an id
  // whose record its owner deleted, and an id this connection's tier may not
  // see. See the header of `routes.js`. Spelled in `sessions.js` so the refusal
  // `updateSession` raises for the last of those is the same object.
  return sessionNotFound();
}

/**
 * The refusal for a connection whose grant, or whose role in this context, does
 * not carry the scope this route needs.
 *
 * Exported because the router checks scope before it builds a store — the same
 * order `/inbox` uses — and a meeting client is owed a meeting error rather
 * than the OAuth-shaped one the MCP transport answers with. The missing scope
 * is named so a client can re-authorize for that one thing.
 */
export function meetingScopeRefusal(needed) {
  const error = new MeetingRefusal(
    403,
    "forbidden",
    `This connection does not hold the ${needed} scope for this context.`
  );
  error.scope = [needed];
  return refusal(error);
}

/**
 * The ack every route answers with, in the contract's `IngestAck` shape.
 *
 * `conflictSafe` and `rejected` are the contract's now — they were sent from
 * here before `IngestAck` had room for them, which made two of the three things
 * this response says undocumented. The first is the one that matters: B2 and
 * Wasabi accept a conditional put and ignore it, and a client whose session is
 * being written last-writer-wins is told rather than left to assume the
 * guarantee it read about. Never dropping the guarantee silently is the
 * standard; this line is how it is not silent.
 */
export function ack(host, session, extra = {}) {
  const summary = sessionSummary(session);
  return json({
    sessionId: summary.id,
    state: summary.state,
    segmentCount: summary.segmentCount,
    notePath: summary.notePath,
    conflictSafe: host.sessions.conflictSafe(),
    ...extra,
  });
}

/* --------------------------------- bodies --------------------------------- */

export async function readJsonBody(request) {
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > LIMITS.requestBytes) {
    throw new MeetingRefusal(413, "invalid", "the request body is too large");
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > LIMITS.requestBytes) {
    throw new MeetingRefusal(413, "invalid", "the request body is too large");
  }
  // An empty body is "no fields", which is exactly what a bare finalize is.
  if (bytes.byteLength === 0) return {};
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalid("the request body must be JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw invalid("the request body must be a JSON object");
  }
  return body;
}

/**
 * Fold the metadata a body carries into a session, as contract events.
 *
 * Convenience fields, not a second shape: `title`, `project`, `source`, `attendees` and
 * `notes` each become the event `applyEvent` already knows, so there is exactly
 * one implementation of what each of them means. A field the body does not
 * carry leaves the stored value alone — a phone re-sending what it knows after
 * a reconnect must not erase a title the watch set.
 *
 * `state` is deliberately **not** one of them. Every state move needs the
 * client's own timestamp to be replay-safe, so moves arrive as `start`,
 * `pause`, `resume` and `end` events in `events`, which is the log the client
 * is keeping anyway.
 */
export function foldMetadata(session, body) {
  let next = session;
  if (typeof body.title === "string") next = fold(next, { type: "title", title: body.title });
  // `null` takes it off again. What is not an ID is passed over: a meeting is never refused over its project.
  if (body.project === null || normalizeProject(body.project) !== null) next = fold(next, { type: "project", project: body.project });
  if (body.source !== undefined && body.source !== null) {
    next = fold(next, { type: "source", source: body.source });
  }
  if (body.attendees !== undefined && body.attendees !== null) {
    if (!Array.isArray(body.attendees)) throw invalid("attendees must be an array");
    for (const attendee of body.attendees.slice(0, LIMITS.attendees)) {
      next = fold(next, { type: "attendee", attendee });
    }
  }
  /*
    Flags fold the same way, and for the same reason attendees do: a client that
    holds the session holds its flags, and a re-send after a reconnect carries
    them in the body rather than as events. Without this, a moment the wearer
    marked reached the gateway only if it happened to be in the request that
    *created* the session — every later press was accepted with a 200 and
    dropped.
  */
  if (body.flags !== undefined && body.flags !== null) {
    if (!Array.isArray(body.flags)) throw invalid("flags must be an array");
    for (const flag of body.flags.slice(0, LIMITS.flags)) {
      // A row the core cannot read is skipped rather than failing the request,
      // for `normalizeSegment`'s reason one field over: a client re-sending
      // everything it holds, with one unreadable entry in it, should land the
      // rest — and `meeting_invalid` is the code clients do not retry, so
      // refusing here parks a whole meeting over one bad number.
      if (normalizeFlag(flag)) next = fold(next, { type: "flag", at: flag.at, label: flag.label });
    }
  }
  next = withTranscription(next, body);
  const markdown = notesFrom(body);
  if (markdown !== null) {
    assertEventWithinLimits({ type: "notes", markdown });
    next = fold(next, { type: "notes", markdown });
  }
  return next;
}

/**
 * The engine that produced this meeting's words, on a session that already
 * exists.
 *
 * It is set when the session is *opened* — `createSession` normalizes it, and
 * an unrecognised word is refused there rather than guessed — because the
 * recorder that is about to run is what knows where the audio is going. What
 * this handles is the two things a later body can carry:
 *
 *  - **A value the contract has never heard of.** Refused, wherever it arrives.
 *    `normalizeTranscription` is the one implementation of what a legal engine
 *    is, and it throws; silently keeping the stored answer would mean a client
 *    with a bug believing it had disclosed something it had not.
 *  - **A different answer from the stored one.** A session that transcribed
 *    nothing may be *raised* to an engine — a recorder that only got going
 *    after the meeting was opened — but an engine is never rewritten, and never
 *    rewritten back to `null`. Audio that has already been streamed to a
 *    service cannot un-leave the machine, so a note that stopped saying so
 *    would be the one lie this field exists to prevent. That is a refusal, not
 *    a silent drop: a client that thinks it can change this has a bug worth
 *    hearing about.
 *
 * Nothing here goes through an event, because the contract has none: like
 * `device`, this is a fact the session was opened with.
 */
function withTranscription(session, body) {
  if (body.transcription === undefined) return session;
  let transcription;
  try {
    transcription = normalizeTranscription(body.transcription);
  } catch (error) {
    throw invalid(error?.message ?? "transcription is not an engine this contract knows");
  }
  const stored = session.transcription ?? null;
  if (transcription === stored) return session;
  if (stored !== null) {
    throw invalid("a meeting's transcription engine is set when the session opens and cannot be rewritten");
  }
  return { ...session, transcription };
}

/** `notes` is the session's field name and `markdown` the event's; both are accepted. */
export function notesFrom(body) {
  if (typeof body.notes === "string") return body.notes;
  if (typeof body.markdown === "string") return body.markdown;
  return null;
}
