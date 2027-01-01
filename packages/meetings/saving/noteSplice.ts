/**
 * Reading a meeting's note and splicing more into it, written back over the
 * version read: a resumed part (`continueInto`), the words a shorter note
 * lacks (`completeInto`), and the note saved as the meeting records
 * (`checkpointNote`). Split out of `convexGateway.ts`, the writer that uses it.
 */
import { lacking } from "./lacking";
import { leftOut, liveReceipt, liveBatch, receiptHolds } from "./liveReceipt";
import { missingMeetingPart } from "../src/missingPart.js";
import { continueMeetingNote, continuesMeetingNote, meetingNoteFacts, parseDuration, parseMeetingNote, renderMeetingNote, RESUMED_PREFIX, splitTranscript, type MeetingPart } from "../src/note.js";
import { mergeSegments } from "../src/transcript.js";
import { projectSince } from "../src/project.js";
import { MeetingGatewayError, type LeavingWords, type MeetingAddress } from "./port";
import { ERRORS, foreignSegmentSessions, type MeetingSession } from "../src/protocol.js";
import { resendable, settledAs, type MeetingCheckpoint } from "./checkpoint";
import type { MeetingContinuation } from "./continuation";
import { MEETING_WRITE_SENTENCES } from "./sentences";

/**
 * How many times a resumed part is read, spliced and written back before the
 * queue takes it. Each round is one person typing into the note in the second
 * between a read and a write; three in a row is a note being edited right now,
 * and the next drain is soon enough.
 */
const CONTINUE_ATTEMPTS = 3;

/** Milliseconds of the span still open, for a note saved mid-recording. */
function runningMs(session: MeetingSession, at: number): number {
  if (session.recordingSince === null || session.recordingSince === undefined) return 0;
  const since = Date.parse(session.recordingSince);
  return Number.isFinite(since) && Number.isFinite(at) && at > since ? at - since : 0;
}

type Keep = (checkpoint: MeetingCheckpoint | null) => Promise<void>;

type ReadNote = (args: { workspaceId: string; path: string }) => Promise<{
  path: string;
  text: string;
  etag: string;
  encrypted?: boolean;
  readOnly?: boolean;
}>;

export function createNoteSplicer(options: {
  readNote?: ReadNote;
  /** The same read, for a look nobody asked for: no open is counted. */
  peekNote?: ReadNote;
  writeNote: (args: { workspaceId: string; path: string; text: string; expectedEtag?: string }) => Promise<{ path: string }>;
  /** Move a note to the trash, over the version read. */
  trashNote?: (args: { workspaceId: string; path: string; expectedEtag: string }) => Promise<unknown>;
  workspaceFor: (to: MeetingAddress) => string | null;
  now: () => string;
  pathFor: (session: MeetingSession, to: MeetingAddress) => string;
  /** The host's own code for a read or a write that failed: `CONFLICT`, `FILE_NOT_FOUND`, or one this knows nothing of. */
  codeOf: (error: unknown) => string;
  /** The same failure as saving reads it: whether to try again, and what to tell the person. */
  asGatewayError: (error: unknown) => MeetingGatewayError;
}) {
  const { now, codeOf, asGatewayError } = options;
  const notePathFor = options.pathFor;
  // Reading cannot consume proof of the last successful checkpoint. Only
  // a write whose outcome is genuinely unknown interrupts that chain.
  const confirmed = new WeakSet<string[]>();
  type Attempt = Parameters<typeof options.writeNote>[0] & { checkpoint: MeetingCheckpoint };
  let uncertainWrite: Attempt | undefined;
  function refused(error: unknown) {
    const code = codeOf(error);
    return code === "CONFLICT" || code === "NOT_AUTHENTICATED" || code === "PRIVACY_MANIFEST_BUSY";
  }
  async function saveCheckpoint(input: Parameters<typeof options.writeNote>[0], checkpoint: MeetingCheckpoint) {
    try {
      const saved = await options.writeNote(input);
      uncertainWrite = undefined;
      return saved;
    } catch (error) {
      // A create conflict can be the retry of a prior commit. Only the
      // version we actually submitted proves that attempt reached the note.
      if (!refused(error)) uncertainWrite = { ...input, checkpoint };
      throw error;
    }
  }

  /**
   * Add a resumed part to the note it continues, and answer with where it went.
   *
   * `null` means there is no note to add it to — it was deleted, or what is at
   * that path now is not this meeting (a different note, an encrypted one) —
   * and the caller files the part as a note of its own. That is the one
   * outcome worse than a spliced note that is still acceptable, because the
   * part is somebody's meeting and a missing destination is not a reason to
   * lose it.
   *
   * ## Read, splice, write back conditionally
   *
   * The note has been the customer's since it landed, so it is read *now*
   * rather than re-rendered from what this device remembers, and written back
   * with the version that was read: the collaboration engine merges from that
   * exact base, and anybody who typed into the note in between turns the write
   * into a `CONFLICT` rather than an overwrite. A conflict is read again and
   * spliced again — the splice is a pure function of the current text and the
   * part — a few times, and then handed back to the queue as transient.
   *
   * ## The retry that already landed
   *
   * The create-only rule the first write relies on does not help here: this is
   * an overwrite by design. So idempotency is the seam — a part whose seam is
   * already in the note is a part whose write landed and whose answer was lost,
   * and it is answered with the path and not added twice.
   */
  async function continueInto(
    workspaceId: string,
    continues: MeetingContinuation,
    session: MeetingSession,
  ): Promise<string | null> {
    return spliceInto(workspaceId, continues.path, (text) => {
      const facts = meetingNoteFacts(text);
      if (facts?.meetingId !== continues.meetingId) return null;
      return {
        session,
        offsetMs: Math.max(continues.offsetMs, facts.recordedMs),
        previousEndedAt: facts.endedAt ?? continues.previousEndedAt,
      };
    });
  }

  /**
   * Finalize met this meeting's own note at its path: add whatever the note
   * does not have yet.
   *
   * Usually nothing (a retry whose first answer was lost), and then nothing is
   * written. But the note can hold less than this device does: another tab
   * filed the meeting early while this one went on recording it
   * (`recordingLease.ts`), and before this the rest of that recording was
   * answered with the shorter note and written nowhere.
   */
  async function completeInto(
    workspaceId: string,
    path: string,
    session: MeetingSession,
    how: { status: string; checkpoint?: MeetingCheckpoint | null; next?: MeetingCheckpoint; current?: () => boolean; keep?: Keep; leaving?: LeavingWords },
  ): Promise<string | null> {
    if (options.readNote === undefined) return null;
    assertOwnTranscript(session);
    const prior = how.checkpoint?.segmentIds;
    const continuous = prior !== undefined && (confirmed.has(prior) || how.checkpoint?.settled === true);
    let prepared: string | undefined;
    return spliceInto(
      workspaceId,
      path,
      (text) => {
        const note = parseMeetingNote(text);
        if (note.frontmatter.type !== "meeting" || note.frontmatter["meeting-id"] !== session.id) return null;
        prepared = undefined;
        let expected = session;
        let source = text;
        const status = note.frontmatter.status;
        if ((status !== "recording" && status !== "paused") || note.frontmatter.ended) {
          // Never reopen another tab's final note during a live checkpoint.
          if (how.status !== "complete") throw new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.noteBusy);
          const facts = meetingNoteFacts(text);
          if (how.leaving) how.leaving.finished = true;
          // This device finished it, without the words it named first, and stopped before hearing so. What was typed
          // since still goes in.
          if (how.leaving?.before && (facts?.parts ?? 1) <= 1) {
            how.leaving.left = how.leaving.before;
            return missingMeetingPart(text, { ...session, transcript: [], flags: [] }, { status: how.status });
          }
          const { duration, started } = note.frontmatter;
          const typed = session.notes?.trim();
          if (typed && !(note.notes ?? "").includes(typed)) {
            throw new MeetingGatewayError(ERRORS.invalid, MEETING_WRITE_SENTENCES.editedCopy);
          }
          // A subsequent resume belongs to a different session. Never
          // splice the initial meeting through its continuation seams.
          if (facts && facts.parts > 1) {
            const lines = (note.transcript ?? "").split("\n");
            const seam = lines.findIndex(line => line.startsWith(RESUMED_PREFIX));
            if (seam < 0 || filedSegments(lines.slice(0, seam).join("\n"), session) !== session.transcript.length) {
              throw new MeetingGatewayError(ERRORS.invalid, MEETING_WRITE_SENTENCES.editedCopy);
            }
            return null;
          }
          if (!facts?.endedAt || typeof started !== "string" ||
              typeof duration !== "string" || !/^(?:\d{1,8}[sm]|\d{1,5}h [0-5]\dm)$/.test(duration)) {
            throw new MeetingGatewayError(ERRORS.invalid, MEETING_WRITE_SENTENCES.editedCopy);
          }
          const elapsed = Date.parse(facts.endedAt) - Date.parse(started);
          if (!Number.isFinite(elapsed) || elapsed < 0) throw new MeetingGatewayError(ERRORS.invalid, MEETING_WRITE_SENTENCES.editedCopy);
          // Older clients can leave duration-ms stale within the same minute.
          // Bound the rounded interval by wall time, even with pauses or a
          // restamped end. A visible turn is always evidence of recorded time.
          const upper = parseDuration(duration) + (duration.endsWith("s") ? 500 : 60_000);
          const cutoff = Math.max(facts.recordedMs, Math.min(upper, elapsed));
          const filed = filedSegments(note.transcript ?? "", session);
          const exact = note.frontmatter["duration-ms"];
          if (exact === String(session.recordedMs) && facts.endedAt === session.endedAt) {
            // This device finished it and never heard so. Words that came in meanwhile are in no note, and are named.
            if (how.leaving) {
              const left = lacking(note.transcript ?? "", session, how.checkpoint?.segmentIds);
              if (left?.length) how.leaving.left = left;
            }
            return null;
          }
          const uncertain = session.transcript.slice(filed).some(row =>
            row.startMs < cutoff);
          if (uncertain) {
            // A missing phrase might be a redaction or an unsaved addition.
            // Park the local copy before advancing either clock.
            throw new MeetingGatewayError(ERRORS.invalid, MEETING_WRITE_SENTENCES.editedCopy);
          }
          if (session.recordedMs <= cutoff) return null;
          // A transcript prefix alone says nothing about redactions. Only
          // later audio is eligible. Typed notes have no trustworthy clock.
          expected = {
            ...session,
            transcript: session.transcript.filter((row, index) => index >= filed && row.startMs >= cutoff),
            notes: "",
            flags: (session.flags ?? []).filter(flag => flag.at >= cutoff),
          };
          // Keep the real heading, even if typed notes use the same heading.
          source = splitTranscript(text).head + "\n## Transcript\n";
        } else {
          const attempt = uncertainWrite?.workspaceId === workspaceId && uncertainWrite.path === path
            ? uncertainWrite : undefined;
          const committed = attempt?.text === text;
          const old = committed ? attempt.checkpoint : how.checkpoint;
          // ETags can be content hashes. A restored redaction can carry the same ETag.
          const batch = finishable(text, session, old, continuous || committed, how.leaving);
          if (batch) {
            expected = batch.session;
            source = batch.source;
            prepared = liveReceipt(batch.base, session, how.status === "complete");
          }
        }
        const part = missingMeetingPart(source, expected, { status: how.status });
        // A verified live batch already selected exactly its new flags.
        // Keep marks before the first word when rebuilding a whole turn.
        if (part && prepared !== undefined) part.session.flags = expected.flags;
        if (part !== null && how.status === "complete") {
          console.warn(`meeting_note_completed meeting=${session.id} segments=${part.session.transcript.length}`);
        }
        return part;
      },
      { seam: false, status: how.status },
      /*
        A meeting renamed after it was first saved: its heading still says
        what it was called then, and nobody else wrote that line, so it moves
        with the name. A heading somebody changed in the note is theirs.
      */
      (text) => {
        const found = text;
        text = prepared ?? text;
        if (how.status !== "complete") return text;
        text = projectSince(text, found, how.checkpoint?.project, session.project);
        const was = how.checkpoint?.title;
        if (was === undefined || was === session.title) return text;
        return text.replace(`\n# ${was}\n`, `\n# ${session.title}\n`);
      },
      session.id,
      how.next ? async input => {
        try {
          await markTrying(input, how.checkpoint ?? null, how.next!, how.keep);
          // Asked last: a meeting discarded or signed out of while the device was writing sends nothing.
          if (how.current?.() === false) throw Error("Meeting closed");
          return await saveCheckpoint(input, how.next!);
        } catch (error) {
          if (!refused(error)) {
            if (prior) confirmed.delete(prior);
          } else if (how.checkpoint?.segmentIds) await how.keep?.(how.checkpoint);
          throw error;
        }
      } : how.leaving ? async input => {
        const { left } = how.leaving!;
        if (left && !(await how.leaving!.keep(left))) throw Error("Meeting closed");
        return options.writeNote(input);
      } : undefined,
    );
  }

  /**
   * Save the meeting so far into its note while it records, so the device is
   * never the only copy of it for longer than one checkpoint.
   *
   * The first save writes the note, create-only, at the path finalize will
   * use; every later one appends the words the note does not have yet. The
   * typed notes wait for the end, where they are added once. `null` when
   * there is nothing to save or nowhere to save it.
   */
  async function checkpointNote(
    to: MeetingAddress,
    session: MeetingSession,
    previous: MeetingCheckpoint | null,
    current?: () => boolean,
    keep?: Keep,
  ): Promise<MeetingCheckpoint | null> {
    if (options.readNote === undefined || session.transcript.length === 0) return null;
    const workspaceId = options.workspaceFor(to);
    if (workspaceId === null) return null;
    // Refuse before any words reach the note: a checkpoint is a write too.
    assertOwnTranscript(session);
    const live: MeetingSession = {
      ...session,
      notes: "",
      recordedMs: session.recordedMs + runningMs(session, Date.parse(now())),
    };
    if (previous?.trying) previous = await settle(workspaceId, session, previous);
    const path = previous?.path ?? notePathFor(session, to);
    const title = previous?.title ?? session.title;
    const segmentWords = session.transcript.map(row => row.text);
    const flagOffsets = (session.flags ?? []).map(flag => flag.at);
    const segmentIds = session.transcript.map(row => row.id);
    const wrote = previous === null ? session.project ?? undefined : previous.project;
    const next: MeetingCheckpoint = { path, title, ...(wrote === undefined ? {} : { project: wrote }), segmentIds, segmentWords, flagOffsets };
    // Resolve an uncertain create before another write can replace its
    // evidence. Read failures leave the original attempt available.
    let create = previous === null;
    if (create && uncertainWrite?.workspaceId === workspaceId && uncertainWrite.path === path) {
      try {
        await options.readNote({ workspaceId, path });
        create = false;
      } catch (error) {
        if (codeOf(error) !== "FILE_NOT_FOUND") throw asGatewayError(error);
      }
    }
    if (create) {
      try {
        const input = { workspaceId, path, text: liveReceipt(renderMeetingNote(live, { now: now() }), session) };
        await markTrying(input, null, next, keep);
        if (current?.() === false) return null;
        await saveCheckpoint(input, next);
        confirmed.add(segmentIds);
        return { ...next, settled: true };
      } catch (error) {
        if (refused(error)) await keep?.(null);
        if (codeOf(error) !== "CONFLICT") throw asGatewayError(error);
      }
    }
    // A note already there was not written with this project, so the finish writes it.
    if (previous === null) delete next.project;
    const landed = await completeInto(workspaceId, path, live, { status: live.state, checkpoint: previous ?? { path, title }, next, current, keep });
    if (landed === null) return null;
    confirmed.add(segmentIds);
    return { ...next, path: landed, settled: true };
  }

  /**
   * `liveBatch`, except that a meeting which has ended is finished either way. When nobody can tell whether the words
   * the note lacks never arrived or were taken out, the note is closed with what it has and what was typed, and the
   * rest is named for the person to add (`addLeftOver`).
   */
  function finishable(text: string, session: MeetingSession, checkpoint: MeetingCheckpoint | null | undefined, sure: boolean, leaving?: LeavingWords) {
    if (leaving) leaving.left = undefined;
    try {
      return liveBatch(text, session, checkpoint, sure);
    } catch (error) {
      if (!leaving || !(error instanceof MeetingGatewayError) || error.message !== MEETING_WRITE_SENTENCES.editedCopy) throw error;
      leaving.left = leftOut(text, session, checkpoint);
      return { source: splitTranscript(text).head + "\n## Transcript\n", base: text, session: { ...session, transcript: [], flags: [] } };
    }
  }

  /** Words a finished note was left without, added after a seam that says when they begin, which also makes it once. */
  async function addLeftOver(workspaceId: string, path: string, session: MeetingSession, segmentIds: readonly string[], current?: () => boolean): Promise<boolean> {
    if (options.readNote === undefined) return false;
    assertOwnTranscript(session);
    const transcript = session.transcript.filter(({ id }) => segmentIds.includes(id));
    if (transcript.length === 0) return false;
    const startedAt = new Date(Date.parse(session.startedAt) + Math.min(...transcript.map(({ startMs }) => startMs))).toISOString();
    const landed = await spliceInto(workspaceId, path, (text) => {
      const { type, "meeting-id": id } = parseMeetingNote(text).frontmatter;
      if (type !== "meeting" || id !== session.id) return null;
      return { session: { ...session, startedAt, transcript, flags: [], notes: "" }, offsetMs: 0, previousEndedAt: null };
    }, { clock: false }, undefined, session.id, async (input) => {
      if (current?.() === false) throw Error("Meeting closed");
      return options.writeNote(input);
    });
    return landed !== null;
  }

  /** Write down what is about to be sent, over the last save that was answered. */
  async function markTrying(
    input: { workspaceId: string; text: string; expectedEtag?: string },
    before: MeetingCheckpoint | null,
    next: MeetingCheckpoint,
    keep: Keep | undefined,
  ): Promise<void> {
    if (keep === undefined) return;
    const { settled: _answered, trying: _older, ...last } = before ?? { path: next.path, title: next.title, ...(next.project === undefined ? {} : { project: next.project }) };
    await keep({
      ...last,
      trying: {
        workspaceId: input.workspaceId,
        ...(input.expectedEtag === undefined ? {} : { etag: input.expectedEtag }),
        ...(resendable(input.expectedEtag) ? { text: input.text } : {}),
        segmentIds: next.segmentIds!, segmentWords: next.segmentWords!, flagOffsets: next.flagOffsets!,
      },
    });
  }

  /**
   * Find out what became of a save that was sent and never answered.
   *
   * The note's own receipt answers first. It names phrases and not their words, so it counts only for a save that
   * changed no phrase the note already had. Otherwise the same save goes again, against the version it was first sent
   * against: a server that has it (it remembers a note's last 64) changes nothing, even if somebody has taken words
   * out since, and one that never got it adds them now. What neither can answer comes back unsettled, and new words
   * stay on the device as they always have.
   */
  async function settle(workspaceId: string, session: MeetingSession, checkpoint: MeetingCheckpoint): Promise<MeetingCheckpoint | null> {
    const { trying, settled: _answered, ...last } = checkpoint;
    if (trying === undefined) return checkpoint;
    if (trying.workspaceId !== workspaceId) return last;
    const { path } = checkpoint;
    const landed = () => {
      uncertainWrite = undefined;
      confirmed.add(trying.segmentIds);
      return settledAs(checkpoint, trying);
    };
    const said = new Map(trying.segmentIds.map((id, index) => [id, trying.segmentWords[index]]));
    const reworded = last.segmentIds?.some((id, index) => said.get(id) !== last.segmentWords?.[index]) ?? false;
    try {
      const { text } = await options.readNote!({ workspaceId, path });
      const { type, "meeting-id": id } = parseMeetingNote(text).frontmatter;
      if (type !== "meeting" || id !== session.id) return last;
      if (!reworded && receiptHolds(text, session, trying)) return landed();
    } catch (error) {
      if (codeOf(error) !== "FILE_NOT_FOUND") throw asGatewayError(error);
      // The save that makes the note never made one.
      return trying.etag === undefined ? null : last;
    }
    if (trying.text === undefined || !resendable(trying.etag)) return last;
    try {
      await options.writeNote({ workspaceId, path, text: trying.text, expectedEtag: trying.etag });
      return landed();
    } catch (error) {
      if (codeOf(error) !== "CONFLICT") throw asGatewayError(error);
      return last;
    }
  }

  /**
   * Read the note, splice in the part `partFor` names, write it back over the
   * version read; a `CONFLICT` reads again. `null` when there is no note to
   * splice into or `partFor` says this note is not one to splice.
   */
  async function spliceInto(
    workspaceId: string,
    path: string,
    partFor: (text: string) => MeetingPart | null,
    spliceOptions: { seam?: boolean; status?: string; clock?: false } = {},
    before: (text: string) => string = (text) => text,
    sessionId?: string,
    save: typeof options.writeNote = options.writeNote,
  ): Promise<string | null> {
    const readNote = options.readNote!;
    for (let attempt = 0; attempt < CONTINUE_ATTEMPTS; attempt += 1) {
      let current: Awaited<ReturnType<typeof readNote>>;
      try {
        current = await readNote({ workspaceId, path });
      } catch (error) {
        if (codeOf(error) === "FILE_NOT_FOUND") return null;
        throw asGatewayError(error);
      }
      if (current.encrypted === true || current.readOnly === true) return null;
      const part = partFor(current.text);
      if (part === null) {
        const facts = sessionId ? parseMeetingNote(current.text).frontmatter : null;
        return facts?.type === "meeting" && facts["meeting-id"] === sessionId ? current.path : null;
      }
      if (continuesMeetingNote(current.text, part)) return current.path;

      const text = continueMeetingNote(before(current.text), part, { now: now(), ...spliceOptions });
      try {
        const landed = await save({
          workspaceId,
          path: current.path,
          text,
          expectedEtag: current.etag,
        });
        return landed.path;
      } catch (error) {
        if (codeOf(error) === "CONFLICT") continue;
        throw asGatewayError(error);
      }
    }
    throw new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.noteBusy);
  }

  /**
   * Move the note a discarded meeting was saved into while it recorded to the trash.
   *
   * Only ever that meeting's own note: whatever else is at the path now is left alone. The version read goes with it,
   * so a note edited in between is read again and goes with the edit.
   */
  async function trashSaved(to: MeetingAddress, sessionId: string, path: string): Promise<"moved" | "gone" | "stays"> {
    const { readNote, trashNote } = options;
    if (readNote === undefined || trashNote === undefined) return "stays";
    const workspaceId = options.workspaceFor(to);
    // The list of workspaces may not be here yet, as `finalize` says.
    if (workspaceId === null) throw new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.unknownContext);
    for (let attempt = 0; attempt < CONTINUE_ATTEMPTS; attempt += 1) {
      try {
        const { text, etag, encrypted, readOnly } = await readNote({ workspaceId, path });
        if (encrypted === true) return "stays";
        const { type, "meeting-id": id } = parseMeetingNote(text).frontmatter;
        if (type !== "meeting" || id !== sessionId) return "gone";
        if (readOnly === true) return "stays";
        await trashNote({ workspaceId, path, expectedEtag: etag });
        return "moved";
      } catch (error) {
        const code = codeOf(error);
        if (code === "FILE_NOT_FOUND") return "gone";
        // The workspace has made the move, and is still telling the rest of the app.
        if (code === "SYNCING") return "moved";
        if (code === "CONFLICT") continue;
        const refusal = asGatewayError(error);
        if (refusal.code !== ERRORS.unavailable) return "stays";
        throw refusal;
      }
    }
    throw new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.noteBusy);
  }

  async function holds(to: MeetingAddress, session: MeetingSession, path: string): Promise<boolean> {
    const workspaceId = options.workspaceFor(to);
    if (options.peekNote === undefined || workspaceId === null) return false;
    const { text, encrypted } = await options.peekNote({ workspaceId, path });
    return encrypted !== true && saysAll(text, session);
  }

  return { continueInto, completeInto, checkpointNote, settle, addLeftOver, trashSaved, holds };
}

/**
 * REFUSE TO WRITE A TRANSCRIPT THAT NAMES ANOTHER MEETING.
 *
 * See the header comment inside `finalize`. `foreignSegmentSessions` answers
 * the meetings this transcript's own segment ids name that are not this
 * session's — the same function `apps/mcp/src/meetings/state.js`'s
 * `assertSegmentsAddressed` and this app's own `controller.apply` build on —
 * so the three checks agree on what "addressed" means without agreeing on
 * anything else about how they are reached.
 *
 * An id that names no meeting at all is not foreign: `foreignSegmentSessions`
 * already draws that line, and repeating it here would refuse every meeting
 * recorded before this repository gave phone chunk ids a meeting to name.
 *
 * The refusal never quotes a word of the transcript, and the sentence a
 * person sees never quotes the foreign meeting's id either — `console.warn`
 * carries that, the same way `controller.apply` logs it, for whoever reads a
 * device's logs rather than for the person waiting on their notes.
 */
export function assertOwnTranscript(session: MeetingSession): void {
  const foreign = foreignSegmentSessions(session.id, session.transcript);
  if (foreign.length === 0) return;
  console.warn(`meeting_transcript_contaminated meeting=${session.id} from=${foreign.join(",")}`);
  throw new MeetingGatewayError(ERRORS.invalid, MEETING_WRITE_SENTENCES.contaminatedTranscript);
}

/**
 * Whether the note is this meeting's and says every word the device has of it, in the order they were said. A note can
 * be finished and short: a clip heard late, by another tab or after a lost answer, is in the record alone.
 */
export function saysAll(text: string, session: MeetingSession): boolean {
  const note = parseMeetingNote(text);
  const { type, "meeting-id": id } = note.frontmatter;
  if (type !== "meeting" || id !== session.id) return false;
  if (!(note.notes ?? "").includes(session.notes.trim()) || session.flags.length > 0) return false;
  // A later part has the same voices: its words are never taken for this one's.
  const lines = (note.transcript ?? "").split("\n");
  const seam = lines.findIndex((line) => line.startsWith(RESUMED_PREFIX));
  const turns = lines.slice(0, seam < 0 ? undefined : seam).flatMap((line) => /^\*\*\[[\d:]+\].*?\*\* — (.+)$/.exec(line)?.[1] ?? []);
  const said = ` ${turns.join(" ").replace(/\s+/g, " ")} `;
  let at = 0;
  for (const row of mergeSegments(session.transcript, [])) {
    const found = said.indexOf(` ${row.text} `, at);
    if (found < 0) return false;
    at = found + row.text.length + 1;
  }
  return true;
}

/** Checkpoint appends may split a turn. Match their actual words in order. */
function filedSegments(text: string, session: MeetingSession): number {
  const placeholder = splitTranscript(renderMeetingNote({ ...session, transcript: [] })).transcript;
  if (text === placeholder) return 0;
  let count = 0;
  for (const line of text.split("\n")) {
    const match = /^\*\*\[([\d:]+)\].*?\*\* — (.+)$/.exec(line);
    if (!match) continue;
    const stamp = match[1]!.split(":").reduce((n, v) => n * 60 + Number(v), 0);
    const first = session.transcript[count];
    if (!first || Math.floor(first.startMs / 1000) !== stamp) return count;
    let words = match[2]!.trim();
    while (words) {
      const phrase = session.transcript[count]?.text.trim();
      if (!phrase || (phrase !== words && !words.startsWith(phrase + " "))) return count;
      words = words.slice(phrase.length).trimStart();
      count++;
    }
  }
  return count;
}
