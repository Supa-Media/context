import type { MeetingCheckpoint } from "./checkpoint";
import type { MeetingContinuation } from "./continuation";
import type { MeetingDestination } from "./destination";
import { ERRORS, type IngestAck, type MeetingSession, type MeetingSessionSummary, type TranscriptSegment } from "../src/protocol.js";

/** Anything the gateway refused or could not do, as data rather than a throw. */
export class MeetingGatewayError extends Error {
  readonly code: string;
  /** The HTTP status, when there was a response at all. */
  readonly status: number | null;

  constructor(code: string, message: string, status: number | null = null) {
    super(message);
    this.name = "MeetingGatewayError";
    this.code = code;
    this.status = status;
  }
}

/**
 * Not written yet, and not failed either: something durable on this device has
 * the write and will send it on its own. The desktop shell's outbox is the one
 * such thing. `sync.ts` keeps the record without counting an attempt against
 * it, so a meeting the machine is still sending is never parked as unsaved.
 */
export class MeetingHeldByDevice extends MeetingGatewayError {
  constructor(message: string) {
    super(ERRORS.unavailable, message);
    this.name = "MeetingHeldByDevice";
  }
}

/**
 * Where the person said this meeting goes, or `null` when nobody was asked.
 *
 * The first argument to every call about a meeting; see the app's
 * `features/meetings/gateway.ts` for why it is the address rather than a trailing option on the finalize.
 */
export type MeetingAddress = MeetingDestination | null;

/**
 * How a finalize says that it finished the note without some of the words. They are named on the device before the note
 * is written, so an app that stops in between still knows the finished note is short.
 */
export interface LeavingWords {
  /** What an earlier finalize of this meeting named. */
  before: readonly string[] | undefined;
  /** What this device has named since, by another tab. Asked when the note turns out to be finished already. */
  stored?(): Promise<readonly string[] | undefined>;
  /** Finish the note there is, and never make one. */
  existing: boolean;
  /** `false` when the meeting is gone from this device, and nothing may be written for it. */
  keep(segmentIds: readonly string[]): Promise<boolean>;
  /** Set when the note was finished without these. */
  left?: readonly string[];
  /** Set when the note was already finished. */
  finished?: true;
}

export interface MeetingsGateway {
  typedWriter?: MeetingsGateway;
  /** Upsert the session's metadata. Idempotent on the session id. */
  putSession(to: MeetingAddress, session: MeetingSession): Promise<IngestAck>;
  /** Append transcript segments. Idempotent on each segment id. */
  putSegments(
    to: MeetingAddress,
    sessionId: string,
    segments: readonly TranscriptSegment[],
  ): Promise<IngestAck>;
  /** Replace the human's Markdown. Wholesale, so it is idempotent by construction. */
  putNotes(to: MeetingAddress, sessionId: string, markdown: string): Promise<IngestAck>;
  /**
   * End, enhance, write to the bucket. Returns the note path it wrote, or
   * already wrote.
   *
   * The folder half of `to` rides on *this* call and only this one: it is the
   * request that turns a session into a note, so the request whose answer is a
   * path is the request that carries where the path goes.
   *
   * **It takes the session, not its id**, and that is not symmetry with
   * `putSession`. `createConvexGateway` composes the note here — it is the
   * writer, not a client of one — and it cannot hold the session from an
   * earlier step: `pendingSteps` skips `session` when the metadata is already
   * acknowledged, so a retry after a restart reaches this call with nothing
   * behind it. `createHttpGateway` uses `session.id` and ignores the rest,
   * which is exactly what it did before.
   */
  finalize(
    to: MeetingAddress,
    session: MeetingSession,
    continues?: MeetingContinuation | null,
    /** Where the note was saved while recording: finalize completes it there. */
    checkpoint?: MeetingCheckpoint | null,
    leaving?: LeavingWords,
  ): Promise<IngestAck>;
  /** Add words a finished note was left without, because the person asked. Twice is once. `false`: not that note. */
  addLeftOver?(to: MeetingAddress, session: MeetingSession, segmentIds: readonly string[], current?: () => boolean): Promise<boolean>;
  /**
   * Save a meeting that is still recording into its note, and answer where.
   * Absent on a writer that cannot read a note back to add to it. A failure
   * here costs a checkpoint, never the recording: the drain catches it.
   */
  checkpoint?(
    to: MeetingAddress,
    session: MeetingSession,
    previous: MeetingCheckpoint | null,
    current?: () => boolean,
    /** Write the save down before it is sent, and put it back when it was refused. See `MeetingCheckpoint.trying`. */
    keep?: (checkpoint: MeetingCheckpoint | null) => Promise<void>,
  ): Promise<MeetingCheckpoint | null>;
  /**
   * Move the note a discarded meeting was saved into to the trash. `gone`: there is no note of this meeting at the
   * path. `stays`: this person may not move it. Throws when asking again could work. Absent on a writer that saves no
   * note while recording.
   */
  trashSaved?(to: MeetingAddress, sessionId: string, path: string): Promise<"moved" | "gone" | "stays">;
  /**
   * Whether the note at the path is this meeting's, and says every word the session has. It only looks: nothing is added,
   * and no open is counted. Throws when it can't be told. Absent on a writer that cannot read a note back.
   */
  holds?(to: MeetingAddress, session: MeetingSession, path: string): Promise<boolean>;
  /**
   * Check a finished meeting against its note once, adding whatever the note
   * lacks. Absent on a writer that cannot read a note back.
   */
  heal?(to: MeetingAddress, session: MeetingSession): Promise<void | boolean>;
  /**
   * Whether this writer can add a resumed part to a note that already exists.
   *
   * `continues` on `finalize` is how it is asked; this is whether asking does
   * anything. A writer that answers no still files the part — as a note of its
   * own, beside the first — because that is what ignoring `continues` does, and
   * a part is never lost for want of a splice. But nothing may *offer* Resume
   * over a writer that cannot keep the promise the offer makes, which is one
   * file: so every surface that draws the offer reads this first.
   *
   * Only the control-plane writer can, today. It reads the note and writes it
   * back conditionally through the same two actions the editor uses. The MCP
   * gateway, and the desktop shell that writes through it, short-circuit a
   * finalize for a meeting they already wrote — the guard that keeps a
   * crash-retry from forking somebody's bucket — and teaching them the
   * difference is a gateway change of its own.
   */
  readonly canContinue?: boolean;
  /**
   * Recent sessions this workspace holds, newest first.
   *
   * Summaries, not sessions: the listing route carries no transcript, and the
   * contract says so — `SessionList` of `MeetingSessionSummary`. Typing this as
   * `MeetingSession[]` claimed a `transcript` field that never arrives.
   */
  list(): Promise<MeetingSessionSummary[]>;
}
