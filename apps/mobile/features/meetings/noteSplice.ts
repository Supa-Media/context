/**
 * Reading a meeting's note and splicing more into it, written back over the
 * version read: a resumed part (`continueInto`), the words a shorter note
 * lacks (`completeInto`), and the note saved as the meeting records
 * (`checkpointNote`). Split out of `convexGateway.ts`, the writer that uses it.
 */
import { missingMeetingPart } from "@context/meetings/missingPart";
import { parseMeetingNote, splitTranscript, type MeetingPart } from "@context/meetings/note";
import { toFileError } from "../console/files/browser";
import { MeetingGatewayError, type MeetingAddress } from "./gateway";
import { continueMeetingNote, continuesMeetingNote, meetingNoteFacts, renderMeetingNote } from "./note";
import { ERRORS, foreignSegmentSessions, type MeetingSession } from "./protocol";
import type { MeetingCheckpoint } from "./checkpoint";
import type { MeetingContinuation } from "./record";
import { MEETING_WRITE_SENTENCES, asGatewayError } from "./writeRefusals";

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

type ReadNote = (args: { workspaceId: string; path: string }) => Promise<{
  path: string;
  text: string;
  etag: string;
  encrypted?: boolean;
  readOnly?: boolean;
}>;

export function createNoteSplicer(options: {
  readNote?: ReadNote;
  writeNote: (args: { workspaceId: string; path: string; text: string; expectedEtag?: string }) => Promise<{ path: string }>;
  resolveWorkspaceId: (contextSlug: string | null) => string | null;
  now: () => string;
  pathFor: (session: MeetingSession, to: MeetingAddress) => string;
}) {
  const { now } = options;
  const notePathFor = options.pathFor;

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
    const part = {
      session,
      offsetMs: continues.offsetMs,
      previousEndedAt: continues.previousEndedAt,
    };
    return spliceInto(workspaceId, continues.path, (text) =>
      meetingNoteFacts(text)?.meetingId === continues.meetingId ? part : null,
    );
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
    how: { status: string; checkpoint?: MeetingCheckpoint | null },
  ): Promise<string | null> {
    if (options.readNote === undefined) return null;
    return spliceInto(
      workspaceId,
      path,
      (text) => {
        if (parseMeetingNote(text).frontmatter.type !== "meeting") return null;
        const part = missingMeetingPart(text, session, { status: how.status });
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
        const was = how.checkpoint?.title;
        if (was === undefined || was === session.title) return text;
        return text.replace(`\n# ${was}\n`, `\n# ${session.title}\n`);
      },
      (text) => {
        // A slow first response can arrive after a later chunk has already
        // been saved. A clock alone cannot prove the earlier words are there.
        // Only rebuild an unchanged machine transcript. Preserve every edit
        // outside it and use the append-only path for edited transcripts.
        const ids = how.checkpoint?.segmentIds;
        if (!ids?.length) return text;
        const prior = new Set(ids);
        const old = session.transcript.filter((segment) => prior.has(segment.id));
        if (old.length !== ids.length || old.length === session.transcript.length) return text;
        const parsed = parseMeetingNote(text);
        if (parsed.frontmatter["meeting-id"] !== session.id || parsed.frontmatter.status === "complete") return text;
        const previous = splitTranscript(renderMeetingNote({ ...session, transcript: old })).transcript;
        if (!previous || parsed.transcript !== previous) return text;
        // Feed the splicer an empty transcript so the whole ordered batch is
        // rendered once, including a repeated phrase at a different time.
        return splitTranscript(text).head + "\n## Transcript\n";
      },
      session.id,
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
  ): Promise<MeetingCheckpoint | null> {
    if (options.readNote === undefined || session.transcript.length === 0) return null;
    const workspaceId = options.resolveWorkspaceId(to?.contextSlug ?? null);
    if (workspaceId === null) return null;
    // Refuse before any words reach the note: a checkpoint is a write too.
    assertOwnTranscript(session);
    const live: MeetingSession = {
      ...session,
      notes: "",
      recordedMs: session.recordedMs + runningMs(session, Date.parse(now())),
    };
    const path = previous?.path ?? notePathFor(session, to);
    const title = previous?.title ?? session.title;
    const segmentIds = session.transcript.map((segment) => segment.id);
    if (previous === null) {
      try {
        await options.writeNote({ workspaceId, path, text: renderMeetingNote(live, { now: now() }) });
        return { path, title, segmentIds };
      } catch (error) {
        if (toFileError(error).code !== "CONFLICT") throw asGatewayError(error);
      }
    }
    const landed = await completeInto(workspaceId, path, live, { status: live.state, checkpoint: previous ?? { path, title } });
    return landed === null ? null : { path: landed, title, segmentIds };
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
    spliceOptions: { seam?: boolean; status?: string } = {},
    before: (text: string) => string = (text) => text,
    prepare: (text: string) => string = (text) => text,
    sessionId?: string,
  ): Promise<string | null> {
    const readNote = options.readNote!;
    for (let attempt = 0; attempt < CONTINUE_ATTEMPTS; attempt += 1) {
      let current: Awaited<ReturnType<typeof readNote>>;
      try {
        current = await readNote({ workspaceId, path });
      } catch (error) {
        if (toFileError(error).code === "FILE_NOT_FOUND") return null;
        throw asGatewayError(error);
      }
      if (current.encrypted === true || current.readOnly === true) return null;
      const base = prepare(current.text);
      const part = partFor(base);
      if (part === null) {
        // Only an unchanged copy of this meeting can acknowledge a retry.
        const facts = spliceOptions.seam === false ? parseMeetingNote(current.text).frontmatter : null;
        return sessionId && facts?.type === "meeting" && facts["meeting-id"] === sessionId ? current.path : null;
      }
      if (continuesMeetingNote(current.text, part)) return current.path;

      const text = continueMeetingNote(before(base), part, { now: now(), ...spliceOptions });
      try {
        const landed = await options.writeNote({
          workspaceId,
          path: current.path,
          text,
          expectedEtag: current.etag,
        });
        return landed.path;
      } catch (error) {
        if (toFileError(error).code === "CONFLICT") continue;
        throw asGatewayError(error);
      }
    }
    throw new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.noteBusy);
  }

  return { continueInto, completeInto, checkpointNote };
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
