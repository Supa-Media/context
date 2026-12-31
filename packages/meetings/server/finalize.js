/** A meeting becoming its note: the claim on a path, the note itself, and the receipt left behind. */

import { renderMeetingNote } from "../src/note.js";
import { isMeetingNotePath, meetingNotePath, normalizeMeetingFolder } from "../src/paths.js";
import { keepProject } from "../src/project.js";
import { hasNothingCaptured } from "../src/session.js";
import { LIMITS, MeetingRefusal, assertEventWithinLimits, assertSessionWithinLimits, completionReceipt, fold, invalid } from "./sessions.js";
import { foldEnd } from "./ending.js";
import { ack, foldMetadata, notFound, readJsonBody } from "./wire.js";

/**
 * `POST /meetings/sessions/:id/finalize` — end the session and write the note.
 *
 * Three steps, in this order, and the order is the whole design:
 *
 * 1. **Claim.** The session moves to `finalizing` and the note path it will
 *    occupy is written into the record, under a conditional write. A second
 *    finalize racing the first loses that write and is told `meeting_conflict`
 *    rather than writing a second note — and a retry after a crash re-reads the
 *    *same* claimed path, so it overwrites its own note instead of scattering
 *    near-duplicates through the customer's bucket.
 * 2. **Write the note.** `renderMeetingNote` produces one file — summary, the
 *    human's notes, and the transcript appended under `## Transcript` — and
 *    `publishNote` decides its visibility from `privacy.md` and records the
 *    audit event.
 * 3. **Receipt.** The record becomes a small completion receipt carrying the
 *    note path and its etag, and the transcript is dropped from it: the note is
 *    canonical and a second copy in the customer's bucket is somebody else's
 *    storage bill.
 *
 * The gateway does not enhance. A summary needs a model, and this worker has no
 * npm dependencies, no key, and no business sending a customer's meeting
 * anywhere they did not choose — so `enhanced` arrives from the client that did
 * it, and a meeting with none gets the note's own placeholder. It is
 * regenerable by definition, so nothing is lost either way.
 *
 * Personal owner recordings always start in meetings/YYYY-MM. Other workspaces
 * may still supply a folder. An existing claim always wins on retry.
 *
 * A folder this gateway will not file into is **not** an error, for the reason
 * an unusable flag row is not one: `meeting_invalid` is the code a client does
 * not retry, so refusing the request would park somebody's forty minutes over
 * one bad string. It falls back to the default folder and the ack carries
 * `folderRejected`, because a fallback nobody is told about is exactly the
 * silent wrong destination this field was added to close. Neither the value nor
 * the path is ever put in a message, a log or an error.
 *
 * `folderRejected` therefore means **"the folder you named is not where this
 * note is"**, which is wider than "the string you sent was malformed" and is
 * the sentence a client can act on. It is set for a folder this gateway will
 * not file into, and equally for a second finalize that names a different
 * folder from the one the claim already reserved — that answer is correct
 * about the meeting and was silent about the request, which is the same
 * appears-to-work-and-does-nothing defect one layer down.
 *
 * ## A claim is kept across a retry, and given back when there is nothing to
 * retry
 *
 * Step 1 reserves a path before step 2 can prove it writable, which is safe
 * exactly while every way step 2 can fail is transient — a bucket that is down,
 * a credential that stopped working, a dropped connection. `body.folder` broke
 * that assumption by making two *deterministic* failures reachable: a folder
 * whose key `normalizePath` refuses, and a folder this connection's tier may
 * not write. Neither will ever succeed, so a sticky claim turned one string
 * into a meeting that could be recorded, could be typed into, and could never
 * be written out — `finalize {}` answering 403 forever, because the claim
 * outlived the request that made it.
 *
 * The first of those is closed at the folder: `normalizeMeetingFolder` now
 * refuses `..` anywhere in a segment, the way `normalizePath` does, so it falls
 * back with `folderRejected` and never reaches a claim. The second cannot be:
 * the tier gate reads `privacy.md`, and `serveMeetings`' own header says why a
 * second implementation of "what visibility does a note get" must not exist
 * here — `publishNote` owns it, and it is injected precisely so this module
 * does not learn it.
 *
 * So the second is handled where it lands rather than before it: **a
 * deterministic refusal from the note write releases the claim.** The claim
 * exists so a *retryable* failure lands on the same note; a refusal that will
 * never succeed has written nothing, so holding its path buys nothing and costs
 * the meeting. Only 400 and 403 release — a 503 or a storage throw keeps the
 * claim, which is the crash-retry property, unchanged and still checked by
 * `the retry lands on the path the first finalize claimed`.
 *
 * ## A session with nothing in it is not filed
 *
 * Checked immediately after the auto-`end`, before a path is ever claimed:
 * `hasNothingCaptured` asks the record this handler holds — no transcript, no
 * typed notes — and a session that qualifies folds straight to `empty` and
 * returns. Nothing is written to the bucket, so there is no note write to fail
 * and no claim for `releaseClaim` to give back; the record itself is the
 * answer, the same way a finished note's record is. A retry of an already-empty
 * finalize answers with the same reason rather than re-deriving one — the same
 * idempotence `alreadyComplete` gives a written note.
 */
export async function finalizeSession(request, host, id) {
  const body = await readJsonBody(request);

  // Validate before claiming. A null or absent folder asks for the default.
  const folder = normalizeMeetingFolder(body.folder);
  const namedFolder = body.folder !== undefined && body.folder !== null;

  let alreadyComplete = null;
  let alreadyEmpty = null;
  const claim = await host.sessions.update(id, async (current) => {
    if (!current) throw notFound();
    if (current.state === "complete") {
      alreadyComplete = current;
      return null;
    }
    if (current.state === "empty") {
      alreadyEmpty = current;
      return null;
    }
    let next = foldMetadata(current, body);
    if (typeof body.enhanced === "string") {
      assertEventWithinLimits({ type: "enhanced", markdown: body.enhanced });
      next = fold(next, { type: "enhanced", markdown: body.enhanced, templateId: body.templateId });
    }
    next = foldEnd(next, body);
    /*
      A session that captured nothing — no transcript, no typed notes — is not
      filed. This is checked against the record this handler actually holds,
      never against anything a client claims, which is what keeps a client's
      optional `emptyReason` a hint about *why* rather than a lever over
      *whether*: see `hasNothingCaptured` and `FinalizeBody.emptyReason`.

      No path is ever claimed for this session, so there is nothing for
      `releaseClaim` to give back and no note write to attempt below.
    */
    if (hasNothingCaptured(next)) {
      const at = typeof body.endedAt === "string" ? body.endedAt : new Date().toISOString();
      return assertSessionWithinLimits(fold(next, { type: "empty", at, reason: emptyReasonFrom(body, next) }));
    }
    if (!next.notePath) {
      // Pin new private recordings even on older clients and unlabelled trees.
      const destination = host.ownPrivate ? "meetings" : folder;
      let candidate;
      try {
        candidate = meetingNotePath(next, { folder: destination ?? undefined });
      } catch {
        // The path is derived from `startedAt`, and a record whose timestamp
        // somebody edited by hand cannot produce one. That is a refusal the
        // owner can act on, not a storage failure to retry forever. The folder
        // cannot reach here: it was resolved before any of this.
        throw invalid("this session's start time is not a timestamp, so it has no note path");
      }
      next = { ...next, notePath: await host.unclaimedPath(candidate, id) };
    }
    return assertSessionWithinLimits(next);
  });

  const flag = (notePath) => folderFlag(namedFolder, folder, notePath);

  // Idempotent by the contract: answer with the note that was already written.
  if (alreadyComplete) {
    return ack(host, alreadyComplete, {
      ...flag(alreadyComplete.notePath),
      etag: alreadyComplete.noteEtag ?? undefined,
    });
  }

  // Idempotent the same way: a session already marked empty stays empty, and a
  // retry answers with the reason that was already recorded rather than
  // re-deriving one, or worse, refusing because there is no longer anything to
  // fold `end` onto.
  if (alreadyEmpty) {
    return ack(host, alreadyEmpty, { emptyReason: alreadyEmpty.emptyReason ?? undefined });
  }

  // The claim folded straight to `empty` above: nothing was written, and there
  // is no path to release — the claim never reserved one.
  if (claim.session.state === "empty") {
    return ack(host, claim.session, { emptyReason: claim.session.emptyReason ?? undefined });
  }

  // Marked complete *before* it is rendered, so the note's own frontmatter says
  // what the meeting is rather than what it was in the middle of. The path is
  // the one the claim reserved, which is what makes the `written` fold legal
  // here and the retry above land on the same file.
  const complete = fold(claim.session, { type: "written", notePath: claim.session.notePath });
  let published;
  try {
    published = await writeNoteFor(host, complete);
  } catch (error) {
    // See the header: a refusal that will never succeed gives the path back, so
    // one bad folder costs a finalize rather than the meeting.
    await releaseClaim(host, claim, error);
    throw error;
  }

  let receipt = completionReceipt(complete, published.path, published.etag);
  let stored = await host.sessions.write(receipt, claim.etag);
  if (stored === false) {
    // Somebody wrote to this record between the claim and the note.
    const fresh = await host.sessions.read(id);
    if (fresh?.session.state === "complete") {
      // The other writer finalized first. Answer with their note rather than
      // overwriting a meeting that is already closed.
      return ack(host, fresh.session, {
        ...flag(fresh.session.notePath),
        etag: fresh.session.noteEtag ?? undefined,
      });
    }
    if (fresh) {
      /*
        The other writer may have been a client's *own recovery* giving up on
        this very finalize: `checkFinalizeTimeout` answers `fail` for a
        finalize this slow, and a queued `fail` is an ordinary `session` write
        that can land in exactly this window. The note is in the bucket by the
        time we are here, so the record has to say so — folding `written` onto
        a `failed` session would refuse the move, leave the note orphaned with
        nothing pointing at it, and answer the client with a deterministic 400
        it will park. `failed -> finalizing` is legal and is the same `end` the
        claim folds; `reopenFailed` puts the meeting's own `endedAt` back
        afterwards, so recovering a finalize never rewrites when it ended.
      */
      const reopened = fresh.session.state === "failed" ? reopenFailed(fresh.session) : fresh.session;
      const merged = fold(reopened, { type: "written", notePath: published.path });
      /*
        A segment batch that landed between the claim and the note write is in
        the record and not in the file. Folding it into a receipt that drops the
        transcript would lose those words permanently — the one failure a
        meeting recorder may not have — so the note is written again over the
        path this session already claimed, which is ours to overwrite.
      */
      const republished =
        merged.transcript.length > complete.transcript.length
          ? await writeNoteFor(host, merged)
          : published;
      receipt = completionReceipt(merged, republished.path, republished.etag);
    }
    stored = await host.sessions.write(receipt, fresh ? fresh.etag : null);
  }
  if (stored === false) {
    throw new MeetingRefusal(409, "conflict", "this session changed while it was being finalized");
  }
  return ack(host, receipt, { ...flag(receipt.notePath), etag: receipt.noteEtag });
}

/**
 * Whether to tell this client that the folder it named is not where the note is.
 *
 * Three cases, one sentence. A folder this gateway will not file into (`folder`
 * is `null`) fell back to the default. A folder the claim did not use — a
 * second finalize naming somewhere else, or a retry after a failed write —
 * answered with the note that already exists. A folder that was honoured, and a
 * request that named none, say nothing at all.
 *
 * The recogniser answers it rather than a string comparison against a prefix:
 * `isMeetingNotePath(meetingNotePath(s, o), o)` is that pair's own contract, so
 * asking it here means "was this note filed into that folder" has exactly one
 * implementation. No `root` is passed, because the builder in this file is not
 * given one either — the two agree by taking the same arguments, which is the
 * whole reason they take arguments.
 *
 * The value is never read back: this answers `true`, or nothing.
 */
function folderFlag(namedFolder, folder, notePath) {
  if (folder === null) return { folderRejected: true };
  if (!namedFolder) return {};
  if (typeof notePath !== "string") return {};
  return isMeetingNotePath(notePath, { folder }) ? {} : { folderRejected: true };
}

/**
 * Take a session a client's own recovery failed back to `finalizing`, without
 * moving when the meeting ended.
 *
 * Only ever reached from the one window where it matters: the note is already
 * in the customer's bucket and the record has changed underneath the claim.
 * `end` is the legal `failed -> finalizing` move — the same one the claim
 * folds — and it restamps `endedAt`, so the meeting's own end time is put back
 * afterwards. It cannot simply be re-sent at the original timestamp: the
 * reducer ignores a replayed `end` at or before the one it already folded,
 * which would leave the session in `failed` and the note orphaned.
 */
function reopenFailed(session) {
  const ended = session.endedAt;
  const reopened = fold(session, { type: "end", at: new Date().toISOString() });
  return typeof ended === "string" ? { ...reopened, endedAt: ended } : reopened;
}

/**
 * Why a session marked `empty` says it captured nothing.
 *
 * Client-supplied and capped — never trusted for *whether* a session is
 * empty, only for *why*: `hasNothingCaptured` in `finalizeSession` is the only
 * thing that decides whether this is reached at all, from the transcript and
 * notes the gateway actually holds. A client that named a reason
 * ("microphone not granted") reads better on a badge than the sentence this
 * function would otherwise invent, and a client that sent none — an older
 * build, or one with nothing to say — gets that sentence instead of an empty
 * one. Never quoted back to a client that sent something unusable, and there
 * is nothing here that could be: a truncation is not a refusal.
 *
 * **Except when this gateway itself took the audio.** `transcribedChunks` is
 * spent before a byte is forwarded (`transcribe.js`), so a session carrying
 * one has had audio through this process whatever came back — a transcription
 * service that answered with nothing, or with an error, on every chunk. "The
 * microphone was never granted" is then wrong in the one direction a person
 * acts on: they would go looking at their permissions for a recording that
 * really happened. The gateway's own knowledge wins over the device's guess
 * here, which is what "the gateway's to accept or replace" means.
 *
 * ## ...and why that sentence stopped naming a fault
 *
 * It used to read *"Audio was recorded, but none of it could be transcribed."*
 * That was true while an empty transcript had one cause. It now has two, and
 * they are not the same news:
 *
 *   - every chunk failed, which is a fault worth going and looking at;
 *   - **every chunk was transcribed and nobody had said anything**, which is
 *     what a quiet room does now that the transcription service refuses the
 *     segments the engine's own evidence marks as silence
 *     (`infra/transcribe-worker/src/transcribe.ts`, after ninety seconds of a
 *     quiet room produced 166 words and filed them into a bucket).
 *
 * **This gateway cannot tell them apart, and deliberately does not buy the
 * ability to.** It would take a second conditional write per chunk to record
 * each answer's outcome on the session — and a quiet chunk is the *ordinary*
 * chunk in a meeting with pauses in it, so that is a write every twenty
 * seconds, on a customer's bucket, to improve one sentence. The recorder
 * already tells the person which it is *while the meeting runs*, from
 * `refusedSegments` on the answer it is holding anyway
 * (`CAPTURE_NOTICES.silent`, and the phone's `NO_SPEECH`), which is both
 * cheaper and better timed.
 *
 * So the sentence says exactly what this side knows: audio went out and no
 * words came back. It names no fault, because there may not be one.
 */
function emptyReasonFrom(body, session) {
  const chunks = typeof session?.transcribedChunks === "number" ? session.transcribedChunks : 0;
  if (chunks > 0) return "Audio was recorded, but no words came back from it.";
  const raw = typeof body.emptyReason === "string" ? body.emptyReason.trim() : "";
  if (!raw) return "Nothing was captured during this meeting.";
  return raw.slice(0, LIMITS.emptyReasonChars);
}

/**
 * Give back the path a claim reserved, when nothing will ever fill it.
 *
 * Only for a refusal, and only a deterministic one: a 400 says the key is not
 * one this gateway writes, a 403 says this connection's tier may not write
 * there, and neither answer changes on a retry. Everything else — a 503, a
 * storage throw, a lost conditional write — is transient, and for those the
 * claim is the whole point: it is what makes a crash-retry land on one note
 * rather than scattering near-duplicates through the customer's bucket.
 *
 * Nothing has been written at the claimed path when this runs. `publishNote`
 * decides visibility and refuses **before** it puts, so the release forks
 * nothing: it returns the session to `finalizing` with no path, and the next
 * finalize claims one from whatever folder it names — the default, when the
 * client sends none.
 *
 * A failure to release is swallowed. The refusal the caller is about to throw
 * is the answer this client needs, and a second error on top of it would
 * replace a sentence somebody can act on with one nobody can.
 */
async function releaseClaim(host, claim, error) {
  if (!(error instanceof MeetingRefusal)) return;
  if (error.status !== 400 && error.status !== 403) return;
  if (!claim?.session?.notePath) return;
  try {
    await host.sessions.write({ ...claim.session, notePath: null }, claim.etag);
  } catch {
    // See above.
  }
}

/** Render one session and hand it to the note writer Context owns. */
function writeNoteFor(host, meeting) {
  const markdown = renderMeetingNote(meeting);
  return host.publishNote({
    path: meeting.notePath,
    markdown,
    over: (previous) => keepProject(markdown, previous, meeting.project),
    segmentCount: meeting.transcript.length,
  });
}
