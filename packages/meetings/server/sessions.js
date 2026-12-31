/**
 * What the server lets a meeting's client send, and how one session becomes the next: the limits, the refusals, who may
 * see a session, the fold, and what stays behind once a meeting is a note. Nothing here reads or writes storage: that is
 * Context's side, `apps/mcp/src/meetings/state.js`, which also says why a session is kept where it is.
 */

import { CLIENT_EVENT_TYPES, ERRORS, REASON_MAX, foreignSegmentSessions } from "../src/protocol.js";
import { applyEvent, applyLog, createSession } from "../src/session.js";
import { normalizeSegment } from "../src/transcript.js";

/**
 * Caps. Every one is a bound on what one authenticated client can be made to
 * store in somebody's bucket — a limit on a mistake and on a hostile client,
 * never a judgement about how long a meeting may be.
 *
 * They live here rather than in the shared core deliberately: the core is a
 * reducer that four surfaces run, and a phone folding its own log offline has
 * no business refusing its owner's meeting. Refusing is the gateway's job,
 * because the gateway is the one writing into storage somebody pays for.
 */
export const LIMITS = Object.freeze({
  /** One POST body: a batch of segments, never a whole meeting. */
  requestBytes: 2_000_000,
  segmentsPerRequest: 1_000,
  /** Roughly a day of continuous speech at a segment every four seconds. */
  segmentsPerSession: 20_000,
  segmentTextChars: 4_000,
  /** The human's own Markdown, which they typed. */
  notesChars: 200_000,
  /** The generated note, which is regenerable. */
  enhancedChars: 200_000,
  /** Events one replay may carry. A reconnecting client sends its log, not its life. */
  eventsPerRequest: 1_000,
  attendees: 200,
  /**
   * Moments a wearer marked. A press every two seconds for an hour is under
   * this, so the bound is on a stuck button and a hostile client rather than on
   * anybody's meeting.
   */
  flags: 2_000,
  /** Records read to answer one recent-sessions listing. */
  listScan: 200,
  listLimit: 50,
  /**
   * The audio one transcription request may carry, as base64 characters.
   *
   * A twenty-second Opus chunk is around a hundred kilobytes; this is roughly a
   * megabyte decoded, which is generous for one chunk and small enough that a
   * body cannot exhaust the isolate. Counted in characters, before anything is
   * decoded, because that is the check that can run without walking an
   * unbounded string.
   */
  transcribeAudioChars: 1_400_000,
  /** The whole body: the audio plus the small JSON around it. */
  transcribeBodyChars: 1_404_096,
  /** The longest single chunk. Five minutes is far past any recorder's clock. */
  transcribeChunkMs: 300_000,
  /**
   * How much audio one meeting may buy transcription for.
   *
   * At one chunk every twenty seconds this is over twelve hours of continuous
   * speech — past any meeting anybody has — and the point is that it bounds a
   * client in a loop rather than somebody's day. It is the only real ceiling on
   * inference this Worker can have: it holds no database, so the count lives in
   * the session record in the customer's own bucket, under the same conditional
   * write as everything else about a session.
   */
  transcribeChunksPerSession: 2_200,
  /** `FinalizeBody.emptyReason` — a sentence for a person, not a stack trace. */
  emptyReasonChars: REASON_MAX,
});

/**
 * The events a *client* may send.
 *
 * Everything the contract defines except `written`, which is the gateway's own:
 * it is the only party that can know a note exists, and it is the event that
 * moves a session to `complete`. A client able to send it could mark a meeting
 * finished that was never written — the session would answer `complete` with a
 * note path pointing at nothing, and the recording would be lost in silence,
 * which is the one outcome this whole feature exists to prevent.
 *
 * The list itself is the contract's `CLIENT_EVENT_TYPES` rather than a copy of
 * it here. A copy is what lets an event added to the union next year arrive
 * refused by a gateway nobody remembered to edit — or, in the direction that
 * actually costs something, lets `written` be added back to a list this file
 * owns alone.
 */
const CLIENT_EVENTS = new Set(CLIENT_EVENT_TYPES);

/**
 * A refusal a meeting client may see.
 *
 * `code` is the key of one of the contract's `ERRORS`, mapped to the wire
 * string at the response boundary in `ingest.js` — one place that spells the
 * error codes, so a typo is a missing key rather than a code no client knows.
 */
export class MeetingRefusal extends Error {
  constructor(status, code, description) {
    super(code);
    this.name = "MeetingRefusal";
    this.status = status;
    this.code = code;
    this.description = description;
  }
}

export function invalid(description) {
  return new MeetingRefusal(400, "invalid", description);
}

/**
 * The tier a session belongs to.
 *
 * A meeting becomes a note, and `publishMeetingNote` gives that note the tier of
 * the connection that filed it: a personal connection's meeting is private, a
 * team connection's is team. The record it becomes that note *from* has to obey
 * the same rule, or the words are readable in flight at a tier they will not be
 * readable at once they land — and `.context/meetings/sessions/<id>.json` holds the
 * title, the attendees, the note path and, until finalize, the transcript.
 *
 * **An unstamped record reads as private.** A record written before this field
 * existed, or one somebody hand-edited, is withheld from the team tier rather
 * than shown to it, because the unsafe reading discloses a private meeting.
 *
 * That is the right direction and it is **not** free, so this says what it
 * costs rather than claiming it costs nothing. A *team*-tier connection with a
 * meeting in flight when this deploys is locked out of it: its next segment
 * batch, its finalize and its re-upsert all answer 404, and the words already
 * in `.meetings/` are unreachable to it. The owner can still rescue that one
 * meeting at private tier, and the note then lands private rather than team.
 * Bounded to meetings open at the moment of deploy, one per client, and a new
 * session is unaffected — a cost worth paying for a default that withholds, but
 * a cost.
 */
export function sessionScopeOf(record) {
  return record?.scope === "team" ? "team" : "private";
}

/**
 * May a caller at this tier see this record at all?
 *
 * Not "may they read some of it" — a session a team connection may not see is
 * answered as absent, which is the same 404 another workspace's id gets. The
 * argument is required and an absent one fails closed, so a future caller that
 * forgets the tier withholds rather than discloses.
 */
export function canSeeSession(record, tier) {
  return sessionScopeOf(record) === "private" ? tier === "private" : true;
}

/**
 * The one answer for a session this caller may not have.
 *
 * Another workspace's id, an id nobody ever recorded, an id its owner deleted,
 * and an id this connection's tier may not see are the same 404. Spelled once
 * here because `ingest.js` and `updateSession` both have to give it and two
 * spellings would be two answers.
 */
export function sessionNotFound() {
  return new MeetingRefusal(404, "forbidden", "no such meeting session in this context");
}

/* ------------------------------ the reducer ------------------------------- */

/**
 * Fold one event, translating the core's refusals into wire refusals.
 *
 * `MeetingTransitionError` and `MeetingEventError` both carry `code:
 * ERRORS.invalid` — "Maps straight onto the wire error, so the gateway does not
 * translate", as the core puts it — so this adds a status and a description and
 * changes nothing else. The message is the core's own and names a state or a
 * field, never note content.
 */
export function fold(session, event) {
  try {
    return applyEvent(session, event);
  } catch (error) {
    if (error?.code) throw new MeetingRefusal(400, refusalKeyFor(error.code), error.message);
    throw error;
  }
}

/**
 * The `ERRORS` key for a wire code the shared core produced.
 *
 * Both of its error classes carry `ERRORS.invalid` today, and this reads the
 * value back rather than assuming it — a core that grew a `conflict` would
 * otherwise be relabelled as a client bug, sending a client that should re-read
 * into a retry loop it cannot win.
 */
function refusalKeyFor(code) {
  for (const [key, value] of Object.entries(ERRORS)) if (value === code) return key;
  return "invalid";
}

/**
 * How much of a client's own `event.type` this file will echo in a refusal.
 *
 * Every other refusal here is built from constants (`LIMITS.*`) or from
 * identifiers `isMeetingId` already bounds to a couple dozen characters
 * (`assertSegmentsAddressed`'s foreign meeting ids). `event.type` has no such
 * shape — `assertEventWithinLimits` only validates the fields a *known* event
 * type carries, so an unrecognised one reaches this line exactly as a client
 * sent it, up to the whole request body. `apps/desktop`'s queue now logs the
 * gateway's own sentence verbatim (`docs/decisions/meetings.md`, "A refusal is
 * shown with the reason the gateway gave for it"), so an unbounded value here
 * is an unbounded write to a customer's log file, not merely a long HTTP body.
 */
const EVENT_TYPE_ECHO_MAX = 40;

/**
 * The characters a client's `event.type` may be echoed with.
 *
 * An event type in this contract is an identifier — `segments`, `notes`,
 * `enhanced`, `written` — and nothing else has a reason to appear in one. So
 * the set is the identifier's own: letters, digits, and the three separators a
 * future namespaced type could plausibly want. Everything outside it is
 * described rather than repeated, because this sentence is written to a log
 * file as the tail of a line somebody parses (see `describeEventType`).
 */
const EVENT_TYPE_ECHO_SHAPE = /^[A-Za-z0-9_.:-]+$/;

/** What a type outside `EVENT_TYPE_ECHO_SHAPE` is called instead of quoted. */
const UNNAMEABLE_EVENT_TYPE = "non-identifier";

/**
 * A client-supplied `event.type`, safe to fold into a refusal sentence.
 *
 * Bounded rather than quoted verbatim or dropped: naming the type a client
 * sent is genuinely useful — it is the one thing here a client author can act
 * on — so the fix is a length limit, the same instinct as
 * `MAX_CHUNK_ID_LENGTH`, rather than the "never quotes what was sent" rule
 * `INVALID_CHUNK_ID` uses for a value with no legitimate reason to be long.
 * `typeof` for a non-string is itself a short, fixed word, so this can never
 * exceed the bound by construction rather than by testing every input shape.
 *
 * **A length bound is not the whole of "safe", and the first version of this
 * function only had that half.** The sentence built here is written to a log
 * file by `apps/desktop` as the tail of one line — `meeting_write_refused
 * session=… kind=… status=… code=…: <this sentence>` — so a value carrying a
 * newline forges a second line in a customer's log, and a CR or an escape
 * sequence rewrites the one already printed, in forty characters or four.
 * That is the same reasoning `assertSafeEtag` and `describeKeyProblem` in
 * `src/store/index.js` already apply to a value that reaches a header or a
 * key, and it is why the shape is checked before the length: an event type in
 * this contract is an identifier (`segments`, `notes`, `enhanced`), so
 * anything that is not one is described rather than echoed. The bound and
 * the shape together are what make this line "a refusal is built from
 * constants and identifiers" rather than a client's text with a ruler held
 * against it.
 */
function describeEventType(type) {
  if (typeof type !== "string") return typeof type;
  if (!EVENT_TYPE_ECHO_SHAPE.test(type)) return UNNAMEABLE_EVENT_TYPE;
  return type.length > EVENT_TYPE_ECHO_MAX ? `${type.slice(0, EVENT_TYPE_ECHO_MAX)}…` : type;
}

/** The same, for a client replaying its log. */
export function foldLog(session, events) {
  if (events === undefined || events === null) return session;
  if (!Array.isArray(events)) throw invalid("events must be an array");
  if (events.length > LIMITS.eventsPerRequest) {
    throw invalid(`at most ${LIMITS.eventsPerRequest} events per request`);
  }
  for (const event of events) {
    assertEventWithinLimits(event);
    if (!CLIENT_EVENTS.has(event.type)) {
      throw invalid(`a client may not send a ${describeEventType(event.type)} event`);
    }
    /*
      The replay path carries transcript too — `{type: "segments"}` in a
      client's own log — so the address check belongs here as well as in
      `appendSegments`. A guard on one of two doors is not a guard.
    */
    if (event.type === "segments") assertSegmentsAddressed(session.id, event.segments);
    if (event.type === "segment") assertSegmentsAddressed(session.id, [event.segment]);
  }
  try {
    return applyLog(session, events);
  } catch (error) {
    if (error?.code) throw new MeetingRefusal(400, refusalKeyFor(error.code), error.message);
    throw error;
  }
}

/** Open a session from an upsert body, refusing the same way the fold does. */
export function openSession(body) {
  try {
    return createSession(body);
  } catch (error) {
    if (error?.code) throw new MeetingRefusal(400, refusalKeyFor(error.code), error.message);
    if (error instanceof TypeError) throw invalid("the session body is not a session");
    throw error;
  }
}

/**
 * The bounds, checked before anything is folded.
 *
 * Checked on the way in rather than on the folded result, because the honest
 * answer to "this batch is too big" is a refusal the client can act on — not a
 * silently truncated transcript, which is the one failure mode a meeting
 * recorder must never have.
 */
export function assertEventWithinLimits(event) {
  if (!event || typeof event !== "object") throw invalid("each event must be an object");
  switch (event.type) {
    case "segments":
      if (!Array.isArray(event.segments)) throw invalid("segments.segments must be an array");
      assertSegmentsWithinLimits(event.segments);
      return;
    case "segment":
      assertSegmentsWithinLimits([event.segment]);
      return;
    case "notes":
      if (typeof event.markdown === "string" && event.markdown.length > LIMITS.notesChars) {
        throw invalid("notes are too long");
      }
      return;
    case "enhanced":
      if (typeof event.markdown === "string" && event.markdown.length > LIMITS.enhancedChars) {
        throw invalid("the enhanced note is too long");
      }
      return;
    default:
      return;
  }
}

export function assertSegmentsWithinLimits(segments) {
  if (!Array.isArray(segments)) throw invalid("segments must be an array");
  if (segments.length > LIMITS.segmentsPerRequest) {
    throw invalid(`at most ${LIMITS.segmentsPerRequest} segments per request`);
  }
  for (const segment of segments) {
    if (segment && typeof segment === "object" && typeof segment.text === "string") {
      if (segment.text.length > LIMITS.segmentTextChars) throw invalid("a transcript segment is too long");
    }
  }
}

/**
 * REFUSE A BATCH THAT CARRIES ANOTHER MEETING'S WORDS.
 *
 * A segment id minted by a recorder names, in its own first token, the meeting
 * that produced it (`segmentSessionId`). When that disagrees with the session
 * the batch is being written to, one of two things is true and both are the
 * same refusal: a client routed a batch to the wrong meeting, or somebody is
 * asking this gateway to append words to a meeting they were not spoken in.
 *
 * **This is the one refusal in this file that protects a note rather than a
 * bucket.** The desktop's console controller subscribed a fresh `onSegment`
 * handler per meeting and detached none, so every finished meeting of an
 * evening carried a `segments` write full of a *later* meeting's words. Eight
 * of eight. They were refused only because `appendSegments` happened to find
 * those sessions `complete`; a meeting whose finalize had not drained yet — a
 * laptop on a plane, a gateway that was down for a minute — would have taken
 * them, and the note in the customer's bucket would have held a conversation
 * that happened in a different room. Nothing downstream could have told: by the
 * time it is a turn under `## Transcript` there is no id left to check.
 *
 * So the check is here, at the door, on the one fact that survives a wrong
 * envelope.
 *
 * **What it deliberately does not refuse.** A segment id that names no meeting
 * at all — the phone's recorders key their chunks on `String(Date.now())` — is
 * unaddressed rather than misaddressed, and passes. A guard on somebody's
 * transcript may only fail in the direction of accepting what it cannot prove
 * wrong; the alternative is a recorder whose words this gateway silently stops
 * taking the day it changes how it mints ids.
 *
 * **The whole batch is refused, not the offending rows.** `countUnusable`'s
 * "store forty-nine of fifty" is right for a row the merge cannot read, and
 * wrong here: a batch with somebody else's words in it was addressed by
 * something that does not know whose words it is holding, and the rest of it is
 * not more trustworthy than the part that gave it away.
 *
 * **The refusal is about the caller's own request and nothing else**, the rule
 * `toolArguments.js` states for the tool layer. Both ids in the message came
 * from the body that was just sent, so it discloses nothing about what exists
 * — this runs before the session is read — and it never carries a word of the
 * text it is refusing.
 */
export function assertSegmentsAddressed(id, segments) {
  const foreign = foreignSegmentSessions(id, segments);
  if (foreign.length === 0) return;
  throw invalid(
    `these segments were minted for another meeting (${foreign.join(", ")}); ` +
      "send each meeting's transcript to its own session"
  );
}

/** How many rows of a batch the merge could not use: no id, no text, a bad clock. */
export function countUnusable(segments) {
  return (segments || []).filter((segment) => normalizeSegment(segment) === null).length;
}

export function assertSessionWithinLimits(session) {
  if (session.transcript.length > LIMITS.segmentsPerSession) {
    throw invalid(`a session holds at most ${LIMITS.segmentsPerSession} segments`);
  }
  if (session.attendees.length > LIMITS.attendees) throw invalid("too many attendees");
  if ((session.flags?.length ?? 0) > LIMITS.flags) throw invalid("too many flags");
  return session;
}

/**
 * The completion receipt: what stays behind once a meeting is a note.
 *
 * No transcript, no `notes`, no `enhanced` — the note holds all three and is
 * canonical. Attendee *names* stay, so a client can list what it recorded
 * without opening every note; addresses do not, because the note has them and a
 * second copy of somebody's email is a second thing to leak.
 */
export function completionReceipt(session, notePath, noteEtag) {
  return {
    id: session.id,
    version: session.version,
    title: session.title,
    state: "complete",
    /*
      Carried, not re-derived. This object is built fresh rather than spread
      from the session, so every field it does not name is dropped — and the
      tier is the one field whose absence is not cosmetic: an unstamped record
      reads as `private`, so a team connection that just finished a meeting
      would be refused its own receipt, its listing, and the idempotent replay
      the contract promises it.
    */
    scope: sessionScopeOf(session),
    startedAt: session.startedAt,
    endedAt: session.endedAt ?? null,
    recordedMs: session.recordedMs ?? 0,
    source: session.source ?? { kind: "unknown" },
    attendees: (session.attendees ?? []).map((attendee) => ({ name: attendee.name })),
    segmentCount: (session.transcript ?? []).length,
    // Dropped for the reason the transcript is: the flags are *in* the note now,
    // as `> [!flag]` beside the turns they were pressed during, and the note is
    // canonical. A second copy in `.meetings/` is somebody's storage bill.
    flags: [],
    device: session.device ?? { platform: "web" },
    // Kept, where the transcript is dropped. It is one word, it is the answer
    // to "did this meeting's audio leave the machine", and the receipt is what
    // a client lists without opening every note.
    transcription: session.transcription ?? null,
    notePath,
    noteEtag,
    finalizedAt: new Date().toISOString(),
    transcript: [],
    notes: "",
    enhanced: null,
    templateId: session.templateId ?? null,
    failureReason: null,
    recordingSince: null,
    appliedAt: session.appliedAt ?? {},
  };
}

/** What a client is told about a session — everything except the transcript. */
export function sessionSummary(session) {
  return {
    id: session.id,
    version: session.version,
    title: session.title,
    state: session.state,
    startedAt: session.startedAt,
    endedAt: session.endedAt ?? null,
    recordedMs: session.recordedMs ?? 0,
    source: session.source ?? { kind: "unknown" },
    attendees: session.attendees ?? [],
    device: session.device ?? { platform: "web" },
    transcription: session.transcription ?? null,
    segmentCount: Array.isArray(session.transcript) && session.transcript.length
      ? session.transcript.length
      : (session.segmentCount ?? 0),
    notePath: session.notePath ?? null,
    failureReason: session.failureReason ?? null,
    emptyReason: session.emptyReason ?? null,
  };
}
