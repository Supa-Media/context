/**
 * The refusals a meeting's write can meet, and the sentences they become.
 *
 * Split out of `convexGateway.ts`, unchanged, so that file stays under the
 * size the architecture check reviews.
 */
import { toFileError } from "../console/files/browser";
import { MeetingGatewayError } from "./gateway";
import { ERRORS, MEETING_WRITE_SENTENCES } from "./protocol";

export { MEETING_WRITE_SENTENCES };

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
 * `` `[CONVEX A(functions/files:readNote)] ${message}\n  Called by client` ``,
 * so forwarding it puts a stack-trace-shaped string carrying whatever the
 * storage adapter said — a bucket name, a host, a signed URL, a provider's raw
 * XML — on a meeting card.
 *
 * A throw that is not a `ConvexError` unwraps to `UNKNOWN`, which is what
 * `features/offline/sync.ts` already treats a dropped socket as. That is the
 * honest reading: nobody on the far end evaluated this request.
 *
 * ## The codes are the ones a save actually answers
 *
 * This mapping used to name `FORBIDDEN` and `NOT_FOUND`, and a save
 * then produced neither, so the branch was dead and **every real refusal parked the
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
 *  - **`STORAGE_UNSAFE`** — how the gateway answers a read or a save it can't finish just now
 *    (`gatewayNoteRead.ts`), an overloaded workspace included. Nothing was refused.
 *  - **`STORAGE_NOT_CONNECTED`, `STORAGE_UNUSABLE`** — retried, then parked by
 *    `MAX_SYNC_ATTEMPTS` with a sentence, which is the right shape for
 *    something a person fixes elsewhere in the app and comes back from.
 *  - **`RATE_LIMITED`, `WRITE_BUDGET_EXCEEDED`** — this person's grants for the hour, or the workspace's saves for
 *    the minute, are used up. Nothing was sent, or nothing was written.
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
  if (code === "STORAGE_FAILED" || code === "STORAGE_UNSAFE" || code === "PRIVACY_MANIFEST_BUSY" || code === "RATE_LIMITED" || code === "WRITE_BUDGET_EXCEEDED") {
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
