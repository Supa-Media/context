import { parseContinuation, type MeetingContinuation } from "./continuation";
import { parseCheckpoint, type MeetingCheckpoint } from "./checkpoint";
import { parseDestination, type MeetingDestination } from "./destination";
import { ERRORS } from "../src/protocol.js";
import type { MeetingSession, TranscriptSegment } from "../src/protocol.js";
import { parseRemoval, type Removal } from "./removal";
import { hasNothingCaptured } from "./state";
import { MEETING_WRITE_SENTENCES } from "./sentences";

/**
 * What one meeting looks like on this device, and what still has to reach the
 * gateway.
 *
 * Store the current projection and the last acknowledgement for each of
 * session, segments, notes and finalize. The gateway accepts idempotent
 * upserts, so retries only need the difference between those two snapshots.
 *
 * ## What is never dropped
 *
 * The human's notes and the transcript are the only copy of something that
 * happened once. Nothing in this feature evicts, ages out or bounds a record
 * that has not reached the bucket — the same rule `features/offline/cache.ts`
 * draws between a disposable copy and somebody's typing. A record leaves only
 * when its note is in the bucket (`state: "complete"`, with a `notePath`) and
 * was read back there, days after it ended (`letGo.ts`, browsers only), or when
 * the person discards it.
 *
 * ## What an acknowledgement is, and what it is not
 *
 * `acked` is a claim about the **gateway**, not about the bucket. The gateway
 * holding a segment is not the same as the customer's bucket holding the note,
 * and only `notePath` says the second. So nothing here is drawn as "saved":
 * `copy.ts` renders a synced-but-unfinalised meeting as still on the device.
 *
 * That distinction — "the finalize was accepted and the note is not there yet",
 * which is `acked.finalized` with a null `notePath` — is **client-local by the
 * contract**, and `protocol.js` says so outright under "what is client-local".
 * It is this device's knowledge of a request it made, not a state of the
 * meeting: it is never sent, there is no `MeetingState` for it, and `notePath`
 * from the gateway stays the only answer to "is this meeting in the bucket".
 */

/** A fingerprint of the metadata the `session` route carries. */
export type MetadataFingerprint = string;

export interface MeetingAck {
  /** The metadata fingerprint the gateway last acknowledged, or `null`. */
  metadata: MetadataFingerprint | null;
  /** Segment ids the gateway has confirmed holding. */
  segmentIds: string[];
  /** The exact Markdown the gateway last acknowledged, or `null` for none. */
  notes: string | null;
  /** Finalize has been accepted; the gateway owns the note from here. */
  finalized: boolean;
}


export interface MeetingRecord extends Removal {
  /** Bumped when this shape changes; a record from another version is discarded. */
  version: 1;
  workspaceId: string;
  session: MeetingSession;
  /** Never submit a typed note to a disconnected native outbox. */
  typedOnly?: true;
  /** Complete transcript batches already committed with this local note. */
  savedChunks?: string[];
  /** Device-only queue handle. Never part of MeetingSession or a sync request. */
  localQueue?: string;
  acked: MeetingAck;
  /**
   * Where this meeting is going, or `null` when nobody was asked.
   *
   * **Client-local, like `acked`, and for the same reason `acked` is**: it is
   * this device's knowledge of a request it is going to make, not a property of
   * the meeting the gateway holds. `MeetingSession` is the contract's shape and
   * is not widened here (`protocol.ts`: nothing is added on the way through);
   * the destination reaches the gateway as an argument to `finalize`, which is
   * the call that turns a session into a note.
   *
   * It lives on the *record* rather than in the sheet that asked, because a
   * recording outlives the screen that started it — the whole reason the
   * controller is not a provider. Finalize can be minutes and a process later.
   *
   * `null` is honest rather than a gap to be filled in. A record restored from
   * a build before the question existed, and the meetings list's own one-tap
   * record, both genuinely chose nothing, and the gateway's default is the
   * right answer for both. Rewriting `null` into a guessed destination would be
   * this device claiming somebody chose something they were never asked about.
   *
   * **Nothing rewrites it after `start()` either, and that has a cost** — a
   * meeting the gateway refuses *because of its folder* can only ever be
   * retried into the same folder. See `retrySync`, which is where the wedge is
   * written down.
   */
  destination: MeetingDestination | null;
  /**
   * The gateway said the folder this meeting named is not where the note is.
   *
   * Client-local like `acked`, and set from `IngestAck.folderRejected` — the
   * contract's own field, whose note says why reading it is not optional:
   * "without it the destination control would be back to appearing to work and
   * doing nothing". It covers both ways that happens: a folder the gateway will
   * not file into, which falls back to the default rather than losing the
   * meeting, and a folder a later finalize named after the path was claimed.
   *
   * Absent rather than `false` when nothing was refused, so a record written by
   * a build before this existed and a meeting whose folder was honoured read
   * the same — which they are. It says nothing about *which* folder was used:
   * `session.notePath` is the only answer to that, and it is the gateway's.
   */
  folderRejected?: true;
  /** The phrases its finished note was left without, by id, until the person adds them. See `LeavingWords`. */
  leftOver?: string[];
  /**
   * An older build parked this ended meeting, and opening the app asked again. That may finish the note it has and
   * never make one: somebody may have moved it. The person's own Retry clears this.
   */
  reopened?: true;
  /**
   * This recording was cut short by the device, not by a person.
   *
   * Client-local like `acked` and `folderRejected`, and for the sharper of
   * their two reasons: it is a fact about *this device's* last run, and the
   * gateway has no way to know it and no business being told. It is set by
   * `recoverInterruptedRecordings` when a process that was recording is found
   * gone at launch.
   *
   * **It is deliberately not written into the note.** The note is the
   * customer's file, and "your phone restarted" is a fact about our software
   * on a particular evening, not about their meeting — a sentence they would
   * have to delete out of their own document. The app says it instead, for as
   * long as it is worth saying.
   *
   * Absent rather than `false`, so a record written by a build before this
   * existed and a meeting that ended the ordinary way read the same — which
   * they are.
   */
  interrupted?: true;
  /**
   * This recording is a later part of a meeting whose note already exists.
   * Absent for an ordinary meeting. See `MeetingContinuation`.
   */
  continues?: MeetingContinuation;
  /** Where the note was saved while recording, and when. See `MeetingCheckpoint`. */
  checkpoint?: MeetingCheckpoint;
  /** This finished meeting was checked against its note once, on opening the app. */
  noteChecked?: true;
  /** ISO timestamp the currently-open recording interval started at. */
  runningSince: string | null;
  /** When anything about this record last changed, for ordering a restore. */
  updatedAt: number;
  /** Sync attempts that reached the gateway and were refused or failed. */
  attempts: number;
  /** Set when the gateway refused for a reason retrying will not fix. */
  rejection?: { code: string; message: string; noticedAt: number };
  /** The last transient failure, for the person who asks why it is still here. */
  lastError?: string;
  /**
   * When `controller.recoverStaleFinalizes` last forced this session's
   * `finalizing` back to the front of the queue, so a second stale sighting
   * can tell "still within its one retry's own window" from "the retry did
   * not help either" — `checkFinalizeTimeout`'s own `retriedAt`
   * (`@context/meetings/recovery`). Meaningless once the session has left
   * `finalizing`, and nothing clears it explicitly: a session that reaches
   * `complete`, `empty`, or `failed` is not read again by that function.
   */
  retriedAt?: number;
  /**
   * The desktop shell has this meeting's finalize in its own queue, and the
   * bucket does not have it yet.
   *
   * Not a failure, and that is what this flag is for. The shell's outbox is
   * durable and drains on its own timer with no page open, so a finalize it
   * answered "queued" is being sent by something; counting that answer toward
   * `MAX_SYNC_ATTEMPTS` parked a meeting the machine was still holding and put
   * "Not saved to your context" over the app with a Retry that could only get
   * the same answer again. A held record is asked again on every drain (the
   * shell answers with the note's path once it lands) and is never failed by
   * `recoverStaleFinalizes`. Cleared by the first acknowledged step.
   */
  handedOver?: true;
  /**
   * The problem this person already closed the bar for, as `landingKey` spells
   * it. The bar stays down while the meeting's problem is still that one, and
   * comes back only for a different one. The meeting itself, its page and its
   * row in the list are untouched: this hides a notice, never a recording.
   *
   * On the record rather than on the account because the stranded meeting
   * exists only on this device; there is no other device it could be dismissed
   * from.
   */
  noticeDismissed?: string;
}

/**
 * What a desktop shell says when it is holding a finalize, as the page draws
 * it. Here rather than in `desktopGateway.ts` so `parseRecord` can recognise a
 * meeting an earlier build parked over this sentence and put it back.
 */
export const QUEUED_ON_THIS_MACHINE =
  "This meeting is queued on this machine and will be filed as soon as your workspace can be reached.";
/** How that sentence began in every build: the ones that parked a meeting over it said "context" where this says "workspace". */
const QUEUED_AS_EVER_SAID = "This meeting is queued on this machine and will be filed as soon as your ";

export const MEETING_RECORD_VERSION = 1;

export function emptyAck(): MeetingAck {
  return { metadata: null, segmentIds: [], notes: null, finalized: false };
}

/**
 * Everything the `session` route carries, as one comparable string.
 *
 * Deliberately built from named fields rather than `JSON.stringify(session)`:
 * the transcript and the notes have their own routes, and folding them in here
 * would re-send the whole session's metadata on every keystroke.
 *
 * `enhanced` and `notePath` are excluded for the opposite reason — they are
 * things the *gateway* tells the client, so including them would make every
 * answer from the gateway look like a local change to be sent back.
 */
export function metadataFingerprint(session: MeetingSession): MetadataFingerprint {
  return JSON.stringify([
    session.id,
    session.version,
    session.title,
    // Flags ride on the session route, so a moment the wearer marked has to
    // change this or it never syncs.
    session.flags,
    session.state,
    session.startedAt,
    session.endedAt,
    session.recordedMs,
    session.source,
    session.attendees,
    session.device,
    ...(session.project === undefined ? [] : [session.project]),
  ]);
}

/** One request the gateway still owes an answer to. */
export type SyncStep =
  | { kind: "session" }
  | { kind: "segments"; segments: TranscriptSegment[] }
  | { kind: "notes"; markdown: string }
  | { kind: "finalize" };

/**
 * What this record still has to send, in the order it has to be sent in.
 *
 * The order is a correctness rule, not a preference. `segments`, `notes` and
 * `finalize` are all addressed to `/meetings/sessions/:id/…`, so the session
 * has to exist at the gateway before any of them mean anything — and `finalize`
 * is last because it is what turns everything sent before it into a note. A
 * finalize that overtook the last batch of segments would write a note missing
 * the end of the meeting.
 */
export function pendingSteps(record: MeetingRecord): SyncStep[] {
  const steps: SyncStep[] = [];
  const { session, acked } = record;

  if (metadataFingerprint(session) !== acked.metadata) steps.push({ kind: "session" });

  const held = new Set(acked.segmentIds);
  const unsent = session.transcript.filter((segment) => !held.has(segment.id));
  if (unsent.length > 0) steps.push({ kind: "segments", segments: unsent });

  /*
    `?? ""` rather than a plain comparison against `null`. A meeting nobody
    typed into has `notes: ""` and has never been acknowledged, and the two are
    the same fact — so comparing them as different values makes every silent
    meeting POST an empty body to somebody's gateway for nothing. Deleting
    everything you typed still syncs, because the acknowledgement then holds
    the old text and `"" !== "what I typed"`.
  */
  /*
    AND NOT ONCE THE NOTE EXISTS, for the same reason `finalize` is not offered
    then — one line down, one step later, and the two guards are the same rule.

    A `complete` session's notes have nowhere to go. The gateway refuses the
    route outright — *"this session is already complete; edit the note
    instead"* — and `createConvexGateway`'s `putNotes` acknowledges locally and
    writes nothing, because on that path the note *is* the write and it has
    already happened. So a `notes` step on a complete session is a request that
    can only be refused or no-op'd, and one that never clears: `ackStep` would
    settle it against a refusal that is not coming, so `isSynced` would answer
    false forever and `MeetingPage` would print "the rest of this meeting
    is still being sent from this device" under a note that is finished.

    This was unreachable until the note screen let somebody type after a meeting
    ended: `session.notes` stopped changing at `end()`, and the drain sends
    `notes` before `finalize` in the same pass. It is reachable now — a
    keystroke landing in the seconds between the two — and the honest answer is
    that this text is on the device only. `MeetingPage` says exactly that
    and points at the note, which is the one place it can still be added.
  */
  if (session.state !== "complete" && session.notes !== (acked.notes ?? "")) {
    steps.push({ kind: "notes", markdown: session.notes });
  }

  /*
    Only `finalizing` finalizes. A `complete` session has already been through
    it and would get its own note path back — harmless, but a request nobody
    needs against somebody's gateway — and a `recording` one is still going.
  */
  if (session.state === "finalizing" && !acked.finalized) steps.push({ kind: "finalize" });

  return steps;
}

/** Whether anything about this record still has to reach the gateway. */
export function isSynced(record: MeetingRecord): boolean {
  return pendingSteps(record).length === 0;
}

/**
 * Typing that landed after the note did, and so is on this device and nowhere
 * else.
 *
 * The other side of the `state !== "complete"` guard in `pendingSteps`. That
 * guard stops this app asking a gateway to take words it will refuse; this says
 * the consequence out loud, because a queue that quietly drops somebody's notes
 * and a queue that quietly *keeps* them look identical from a screen.
 *
 * It is a narrow window by construction — the seconds between `end()` and the
 * finalize coming back — and it is exactly the window somebody is in when they
 * start adding what they meant to write down during the meeting. The note is
 * where those words go from here, which is what `MeetingPage` says.
 */
export function notesOnlyOnDevice(record: MeetingRecord): boolean {
  return (
    record.session.state === "complete" &&
    record.session.notes !== (record.acked.notes ?? "")
  );
}

/** Record the gateway's acknowledgement of one step. */
export function ackStep(record: MeetingRecord, step: SyncStep, now: number): MeetingRecord {
  const acked = { ...record.acked };
  if (step.kind === "session") acked.metadata = metadataFingerprint(record.session);
  if (step.kind === "segments") {
    acked.segmentIds = [...new Set([...acked.segmentIds, ...step.segments.map((s) => s.id)])];
  }
  if (step.kind === "notes") acked.notes = step.markdown;
  if (step.kind === "finalize") acked.finalized = true;
  const { handedOver: _handedOver, ...rest } = record;
  return { ...rest, acked, updatedAt: now, attempts: 0, lastError: undefined };
}

/* ------------------------------- failures -------------------------------- */

export type SyncOutcome =
  | { kind: "acked" }
  /** Retrying will not change the answer. Parked, and said out loud. */
  | { kind: "rejected"; code: string; message: string }
  /** Might work next time: the connection, the bucket, a lost conditional put. */
  | { kind: "failed"; message: string };

/**
 * Which gateway errors are worth trying again, and why this is an allowlist of
 * the *transient* ones rather than a list of the permanent ones.
 *
 * The same argument `features/offline/sync.ts` makes: a code this build has not
 * heard of — a new one, a refusal added next year — retried on every
 * reconnection forever spends the customer's request quota on something that
 * was never going to succeed, and nobody can see it happening. Unknown
 * therefore means parked and reported, which one press undoes.
 *
 * `conflict` is transient here on the protocol's own instruction — "Bucket
 * write lost a conditional put. Re-read and retry." — and unlike a note save it
 * is not a person's decision to make: two clients finalizing one meeting are
 * writing the same note from the same log, not two divergent drafts.
 */
const TRANSIENT_CODES: ReadonlySet<string> = new Set([ERRORS.unavailable, ERRORS.conflict]);

export function classifySyncFailure(
  error: { code: string; message: string },
): Exclude<SyncOutcome, { kind: "acked" }> {
  if (TRANSIENT_CODES.has(error.code)) return { kind: "failed", message: error.message };
  return { kind: "rejected", code: error.code, message: error.message };
}

/**
 * How many transient failures a record takes before it is parked.
 *
 * Counted across reconnections, exactly as `MAX_ATTEMPTS` in
 * `features/offline/sync.ts` is: a drain stops at the first transient failure,
 * so reaching this means six separate occasions on which the app believed it
 * was online and the gateway disagreed.
 */
export const MAX_SYNC_ATTEMPTS = 6;

/**
 * What `markSyncFailed` says when it parks a meeting.
 *
 * A permanent, correct refusal and a genuinely transient failure are not the
 * same fact, and this is where they used to be flattened into one sentence.
 * Six failed reconnections is a fact about the *connection* — it says nothing
 * about whether this particular meeting has anything worth sending. A session
 * with nothing captured (no transcript, no typed notes) is the permanent case:
 * there is no request a retry could make succeed and no notes "copy your
 * notes out" could find, so the honest sentence says that once rather than
 * offering a retry that cannot work.
 *
 * `end()` (`controller.ts`) and `recoverInterruptedRecordings` beside it both
 * keep a session like this out of the sync queue in the first place, by
 * folding straight to `empty` — which is also why `Landing` in
 * `MeetingPage` checks `session.state === "empty"` before it ever reads
 * `record.rejection`, so a session that took that path never reaches this
 * message at all. This check is the same backstop `convexGateway.finalize`
 * keeps for the same reason its own header gives: a bug in an earlier step
 * should not turn into a false "try again" here, any more than it should turn
 * into a real, empty note in somebody's bucket.
 */
export function markSyncFailed(
  record: MeetingRecord,
  message: string,
  now: number,
): MeetingRecord {
  const attempts = record.attempts + 1;
  if (attempts >= MAX_SYNC_ATTEMPTS) {
    if (hasNothingCaptured(record.session)) {
      return {
        ...record,
        attempts,
        rejection: {
          code: "NOTHING_CAPTURED",
          message:
            "Nothing was captured during this meeting, so there is nothing to send and nothing to copy out.",
          noticedAt: now,
        },
      };
    }
    return {
      ...record,
      attempts,
      rejection: {
        code: "RETRIES_EXHAUSTED",
        /*
          The refusal's own reason, carried through, rather than a generic
          count of attempts standing in for it. `message` is the last thing
          the gateway or the network actually said — always a transient
          sentence here, never a raw status code or a bug's own text, because
          `classifySyncFailure`'s allowlist is what routes a call here at all.
        */
        message: `${message} It is still on this device after several tries — try again, or copy your notes out.`,
        noticedAt: now,
      },
    };
  }
  return { ...record, attempts, lastError: message };
}

/**
 * What stands between a meeting and its next send, given what it holds now.
 *
 * "Nothing was captured" is true only while nothing is: a meeting that could not be sent before anybody spoke is
 * parked with it, and its first word or typed note lifts it. Left standing it hides Retry and keeps the drain away,
 * so the words would never be sent.
 */
export function standingRefusal(
  record: Pick<MeetingRecord, "session" | "attempts" | "rejection" | "lastError">,
): Pick<MeetingRecord, "attempts" | "rejection" | "lastError"> {
  const { session, attempts, rejection, lastError } = record;
  if (rejection?.code === "NOTHING_CAPTURED" && !hasNothingCaptured(session)) {
    return { attempts: 0, rejection: undefined, lastError: undefined };
  }
  return { attempts, rejection, lastError };
}

export function markSyncRejected(
  record: MeetingRecord,
  rejection: { code: string; message: string },
  now: number,
): MeetingRecord {
  return {
    ...record,
    attempts: record.attempts + 1,
    rejection: { ...rejection, noticedAt: now },
    lastError: undefined,
  };
}

/**
 * Put a parked record back in the queue, unchanged, at the person's request.
 *
 * **"Unchanged" includes the destination, and that leaves a wedge on this side
 * of the gateway.** A team-tier connection naming a folder its tier may not
 * write is refused 403, and the gateway treats that as deterministic:
 * `releaseClaim` in `packages/meetings/server/finalize.js` gives the reserved path
 * back so that "the next finalize claims one from whatever folder it names —
 * the default, when the client sends none".
 *
 * There is no next folder here. `destination` is fixed at `start()`, for the
 * reason its own doc gives, and this is a retry rather than a re-aim — so every
 * press names the folder that was refused, and the gateway releases a claim
 * nobody comes back for. The gateway-side wedge is closed; the client-side one
 * is not.
 *
 * **Recorded rather than fixed**, because both ways out are product decisions
 * with real costs: a second surface for choosing a destination, which is what
 * `useMeetingFlow` exists to avoid, or a Retry that silently means "into your
 * inbox instead", which is the class of silent redirection this whole seam
 * exists to close. The argument is in
 * [meetings](../../../../docs/decisions/meetings.md), beside the folder claim.
 * Nobody's notes are lost — they are on the device — but from the phone they
 * cannot reach the bucket without discarding and re-recording.
 */
export function retrySync(record: MeetingRecord): MeetingRecord {
  if (record.rejection === undefined) return record;
  return { ...record, attempts: 0, rejection: undefined, lastError: undefined };
}

/**
 * Ask the gateway about this finalize again.
 *
 * `retrySync` clears a *refusal*, and for a meeting the gateway refused that
 * is the whole of it. It is not the whole of it for the meeting this function
 * exists for, and the difference is what lost one.
 *
 * **"Finalize accepted, no path yet" is not a refusal.** It is the gateway
 * saying "I have it, the bucket does not" (`sync.ts`), and it sets
 * `acked.finalized`. With that set, `pendingSteps` offers no finalize step —
 * correctly, since one was accepted — and `retrySync` answers a record with no
 * `rejection` by returning it **unchanged**. So every automatic path through
 * `retrySync` was a no-op for this state: `recoverStaleFinalizes` stamped
 * `retriedAt` on a record it sent nothing for, waited out a second window, and
 * failed the meeting. `sync.ts` says the answer "arrives through the list";
 * nothing in this app has ever called `gateway.list()`.
 *
 * So the ack is cleared and the step comes back. The protocol is idempotent by
 * construction — "finalize on an already-complete session returns the note path
 * it already wrote rather than writing a second note" — which is what makes
 * asking again the right move rather than a risk of two files.
 *
 * **One function, because two callers drifted.** `retryFinalize` had this half
 * and said in its own header that without it the method "does nothing at all in
 * the case it exists for". The automatic retry beside it never got that half.
 * They are the same question now, asked in one place.
 */
export function reopenFinalize(record: MeetingRecord): MeetingRecord {
  const cleared = retrySync(record);
  if (!record.acked.finalized) return cleared;
  return { ...cleared, acked: { ...cleared.acked, finalized: false } };
}

/**
 * Read a record back off the store.
 *
 * Anything that is not exactly this version's shape comes back `null` rather
 * than as a throw or a half-parsed session, for `parseOutbox`'s reason: a
 * record we cannot read is a record we cannot send, and crashing the app on
 * launch over one helps nobody. The caller keeps the raw key so a person can
 * still be told a meeting could not be restored.
 */
export function parseRecord(raw: string | null, workspaceId: string): MeetingRecord | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Partial<MeetingRecord>;
  if (record.version !== MEETING_RECORD_VERSION) return null;
  if (record.workspaceId !== workspaceId) return null;
  if (!isSession(record.session)) return null;
  const prefix = record.session.id + "-";
  const acked = isAck(record.acked) ? record.acked : emptyAck();
  const continues = parseContinuation(record.continues);
  const checkpoint = parseCheckpoint(record.checkpoint);
  return {
    version: MEETING_RECORD_VERSION,
    workspaceId,
    /*
      A record written before the contract carried flags reads as one with
      none. Not a version bump: bumping discards the record, and discarding a
      record is discarding somebody's meeting to avoid an empty array.
    */
    session: { ...record.session, flags: record.session.flags ?? [] },
    /*
      Re-validated rather than trusted, and dropped rather than refused. The
      folder on a restored record becomes a key in a request against the
      customer's own bucket, so it goes through the same gate the remembered
      choice and the `?note=` query do — and a record whose destination will not
      parse is still somebody's meeting, so it loses its folder and keeps its
      notes. A record written before this field existed reads as `null`, which
      is what it was.
    */
    destination: parseDestination(record.destination),
    ...parseRemoval(record),
    ...(typeof record.localQueue === "string" && /^rec_[a-f0-9]{32}$/.test(record.localQueue)
      ? { localQueue: record.localQueue } : {}),
    ...(Array.isArray(record.savedChunks) ? {
      savedChunks: record.savedChunks.filter((key): key is string => typeof key === "string" &&
        key.startsWith(prefix) && /^(?:(?:mic|system)-)?[0-9]{1,9}$/.test(key.slice(prefix.length))),
    } : {}),
    ...(record.typedOnly === true ? { typedOnly: true as const } : {}),
    // Narrowed rather than carried, so a device that has been edited cannot
    // put anything but the flag itself back on a record.
    ...(record.folderRejected === true ? { folderRejected: true as const } : {}),
    // Narrowed the same way, and for the same reason.
    ...(record.interrupted === true ? { interrupted: true as const } : {}),
    /*
      Re-validated for `destination`'s reason: the path becomes a key in a read
      and a write against the customer's own bucket. A continuation that will
      not parse is dropped rather than the record, which leaves an ordinary
      meeting — its finalize then files the part as a note of its own, which
      loses nothing.
    */
    ...(continues === null ? {} : { continues }),
    ...(checkpoint === null ? {} : { checkpoint }),
    ...(Array.isArray(record.leftOver) && record.leftOver.every((id) => typeof id === "string") ? { leftOver: record.leftOver } : {}),
    ...(record.reopened === true ? { reopened: true as const } : {}),
    ...(record.noteChecked === true ? { noteChecked: true as const } : {}),
    acked,
    runningSince: typeof record.runningSince === "string" ? record.runningSince : null,
    updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
    attempts: typeof record.attempts === "number" ? record.attempts : 0,
    retriedAt: typeof record.retriedAt === "number" ? record.retriedAt : undefined,
    ...restoredSyncState(record),
    ...(typeof record.noticeDismissed === "string" ? { noticeDismissed: record.noticeDismissed } : {}),
  };
}

/**
 * The rejection and handover a record comes back with, after one repair.
 *
 * Builds before `handedOver` existed parked a desktop meeting the shell was
 * still holding: six "queued" answers became `RETRIES_EXHAUSTED` over
 * `QUEUED_ON_THIS_MACHINE`, which is a bar nobody could clear. That rejection
 * is a statement about this app's bookkeeping, not about the meeting, so it is
 * put back as a held handover and the next drain asks the shell again.
 */
function restoredSyncState(
  record: Partial<MeetingRecord>,
): Pick<MeetingRecord, "rejection" | "lastError" | "handedOver" | "reopened"> & { attempts?: number; retriedAt?: undefined } {
  const rejection = record.rejection;
  /*
    Builds before `leftOver` parked a meeting that had ended rather than finish its note without words they could not
    vouch for, so the note went on saying `recording`. Asked again, it is finished.
  */
  if (rejection?.message === MEETING_WRITE_SENTENCES.editedCopy && record.session?.state === "finalizing") {
    return { rejection: undefined, lastError: undefined, attempts: 0, retriedAt: undefined, reopened: true };
  }
  if (
    rejection !== undefined &&
    rejection.code === "RETRIES_EXHAUSTED" &&
    typeof rejection.message === "string" &&
    rejection.message.startsWith(QUEUED_AS_EVER_SAID)
  ) {
    return { rejection: undefined, lastError: QUEUED_ON_THIS_MACHINE, handedOver: true };
  }
  /*
    The Mac app could not write its own queue file (`ENOENT ... outbox.json`,
    two of its writes sharing one temporary file; fixed in
    `apps/desktop/src/main/store.ts`). Six of those parked the owner's meetings
    of 2026-10-28, and they are this app's failure, not the meeting's: put back
    with a fresh count, so the next drain tries again, and a meeting past
    `SHELL_HOLD_LIMIT_MS` is saved from the window (`desktopGateway.ts`).
  */
  if (
    rejection !== undefined &&
    rejection.code === "RETRIES_EXHAUSTED" &&
    typeof rejection.message === "string" &&
    rejection.message.includes("outbox.json")
  ) {
    return { rejection: undefined, lastError: rejection.message, attempts: 0 };
  }
  if (rejection?.code === "NOTHING_CAPTURED" && isSession(record.session) && !hasNothingCaptured(record.session)) {
    // Parked by a build that never lifted it: see `standingRefusal`.
    return { rejection: undefined, lastError: undefined, attempts: 0 };
  }
  return {
    rejection,
    lastError: record.lastError,
    ...(record.handedOver === true ? { handedOver: true as const } : {}),
  };
}

function isSession(value: unknown): value is MeetingSession {
  if (typeof value !== "object" || value === null) return false;
  const session = value as Partial<MeetingSession>;
  return (
    typeof session.id === "string" &&
    typeof session.title === "string" &&
    typeof session.state === "string" &&
    typeof session.startedAt === "string" &&
    typeof session.notes === "string" &&
    Array.isArray(session.transcript) &&
    session.transcript.every(row => row && typeof row.id === "string" && typeof row.text === "string") &&
    Array.isArray(session.attendees)
  );
}

function isAck(value: unknown): value is MeetingAck {
  if (typeof value !== "object" || value === null) return false;
  const ack = value as Partial<MeetingAck>;
  return Array.isArray(ack.segmentIds) && typeof ack.finalized === "boolean";
}
