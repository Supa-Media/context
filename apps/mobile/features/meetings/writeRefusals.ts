/**
 * The refusals a meeting's write can meet, and the sentences they become.
 *
 * Split out of `convexGateway.ts`, unchanged, so that file stays under the
 * size the architecture check reviews.
 */
import { toFileError } from "../console/files/browser";
import { MeetingGatewayError } from "./gateway";
import { ERRORS } from "./protocol";

/**
 * Every sentence a refused meeting can put in front of a person.
 *
 * Exported so the suite can assert that the set is closed — see
 * `and neither does the server's own prose, vetted or not`. One readable place
 * for "what can this screen say" is worth more than reusing the server's
 * wording, and the server's wording is written for a file editor: `canSee`
 * refusing a write answers *"That file does not exist."*, which is exactly
 * right in a console and a lie on a meeting card.
 */
export const MEETING_WRITE_SENTENCES = {
  unreachable: "Your context could not be reached, so the meeting is being kept here.",
  /** The destination named a context this account cannot reach. */
  unknownContext:
    "This device has not opened the context this meeting is going to, so it is being kept here.",
  /** There was no destination, and no workspace to fall back to. */
  noWorkspaceYet:
    "You have not claimed your @name yet, so there is nowhere for this meeting to go. It is being kept here — claim one and it will be filed.",
  noBucket: "No bucket is connected to that context yet, so the meeting is being kept here.",
  signedOut: "This device is signing back in to your context, so the meeting is being kept here.",
  unreadableFolder:
    "Your context will not take a meeting in that folder at this account's access level. Choose another folder and try again.",
  readOnly: "You can read that context but not write to it, so a meeting cannot land there.",
  notAMember: "You are not a member of the context this meeting is addressed to any more.",
  unverifiedNote: "The original meeting note could not be verified. Check its location before retrying. A retry can create it again.",
  unwritable: "Your context could not write that note.",
  noReadableDate:
    "This meeting's start time is not a date this app can read, so it has no note to be filed under. Copy the note out from this screen.",
  /** `assertOwnTranscript` refused a transcript naming another meeting. */
  contaminatedTranscript:
    "This meeting's transcript could not be verified as its own, so it was not written. Copy your notes out and start again.",
  /** A resumed part's note kept changing under the write. Transient. */
  editedCopy: "A different copy of this meeting has been saved. Copy your notes from this device to keep any missing words.",
  /** The note is finished, and these words were left out of it because somebody may have taken them out. */
  leftOver: "They may have been taken out of the note, so they were not added. Trying again adds them.",
  noteBusy:
    "The note this part is being added to changed while it was being saved, so it is being kept here and will be tried again.",
} as const;

/**
 * A control-plane refusal, in the protocol's four codes.
 *
 * ## The unwrapping is `browser.ts`'s funnel, not a second one
 *
 * `toFileError` is the single place in this app that decides what a thrown
 * thing may say, and the two checks it makes are the ones that matter here:
 * `instanceof ConvexError` **and** a shaped payload. Reading `.data` off
 * anything — which this file did — surfaces the code of any object that happens
 * to have one, and then classifies a meeting on it. And `error.message` is not
 * the server's message at all: on the real wire Convex builds it as
 * `` `[CONVEX A(functions/files:writeNote)] ${message}\n  Called by client` ``,
 * so forwarding it puts a stack-trace-shaped string carrying whatever the
 * storage adapter said — a bucket name, a host, a signed URL, a provider's raw
 * XML — on a meeting card.
 *
 * A throw that is not a `ConvexError` unwraps to `UNKNOWN`, which is what
 * `features/offline/sync.ts` already treats a dropped socket as. That is the
 * honest reading: nobody on the far end evaluated this request.
 *
 * ## The codes are the ones `files.writeNote` actually sends
 *
 * This mapping used to name `FORBIDDEN` and `NOT_FOUND`, and that action
 * produces neither, so the branch was dead and **every real refusal parked the
 * meeting permanently.** What it does send: `NOT_AUTHENTICATED` from
 * `callerId`; `WORKSPACE_NOT_FOUND` / `INSUFFICIENT_ROLE` from
 * `authorizeFileAccess`; `STORAGE_NOT_CONNECTED` / `STORAGE_UNUSABLE` /
 * `STORAGE_FAILED` from `runFileOperation`; and `fileOps`' own codes, of which
 * a write reaches `FILE_NOT_FOUND` (the `canSee` refusal), `PATH_INVALID`,
 * `CONTENT_TOO_LARGE`, `CONFLICT` (handled above, as this meeting's own note)
 * and the `PRIVACY_MANIFEST_*` family.
 *
 * ## The split is transient versus parked, because parked waits for a person
 *
 * Transient is still an allowlist, for `classifySyncFailure`'s reason: a code
 * this build has not heard of, retried on every reconnection, spends the
 * customer's quota on a write that was never going to succeed. What is on it:
 *
 *  - **`NOT_AUTHENTICATED`** — a token refresh is a second in which
 *    `getAuthUserId` answers `null`. Parking a meeting on that is losing it to
 *    a coincidence.
 *  - **`STORAGE_FAILED`, `PRIVACY_MANIFEST_BUSY`** — a bucket that was briefly
 *    unreachable, and somebody else mid-CAS on `privacy.md`.
 *  - **`STORAGE_NOT_CONNECTED`, `STORAGE_UNUSABLE`** — retried, then parked by
 *    `MAX_SYNC_ATTEMPTS` with a sentence, which is the right shape for
 *    something a person fixes elsewhere in the app and comes back from.
 *  - **`UNKNOWN`** — see above.
 *
 * `FILE_NOT_FOUND`, `INSUFFICIENT_ROLE` and `WORKSPACE_NOT_FOUND` park as
 * `forbidden` rather than `invalid`. Both park; the difference is the sentence,
 * and these three are the ones where a person can actually do something —
 * change the folder, ask for a role, pick another context — which is what a
 * parked meeting is waiting for them to do.
 */
export function asGatewayError(error: unknown): MeetingGatewayError {
  const { code } = toFileError(error);

  if (code === "MEETING_PRIVACY_REQUIRED") {
    return new MeetingGatewayError(ERRORS.unavailable, "Recording kept on this device. Check that Meetings and its month folder are private.");
  }
  if (code === "UNKNOWN") {
    return new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.unreachable);
  }
  if (code === "NOT_AUTHENTICATED") {
    return new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.signedOut);
  }
  if (code === "STORAGE_FAILED" || code === "PRIVACY_MANIFEST_BUSY") {
    return new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.unreachable);
  }
  if (code === "STORAGE_NOT_CONNECTED" || code === "STORAGE_UNUSABLE") {
    return new MeetingGatewayError(ERRORS.unavailable, MEETING_WRITE_SENTENCES.noBucket);
  }
  if (code === "FILE_NOT_FOUND") {
    return new MeetingGatewayError(ERRORS.forbidden, MEETING_WRITE_SENTENCES.unreadableFolder);
  }
  if (code === "INSUFFICIENT_ROLE") {
    return new MeetingGatewayError(ERRORS.forbidden, MEETING_WRITE_SENTENCES.readOnly);
  }
  if (code === "WORKSPACE_NOT_FOUND") {
    return new MeetingGatewayError(ERRORS.forbidden, MEETING_WRITE_SENTENCES.notAMember);
  }
  return new MeetingGatewayError(ERRORS.invalid, MEETING_WRITE_SENTENCES.unwritable);
}
