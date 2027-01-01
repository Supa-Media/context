import { INBOX_FOLDER } from "./destination";
import type { MeetingAddress, MeetingSession } from "./protocol";

export { MeetingGatewayError, MeetingHeldByDevice } from "./protocol";
export type { LeavingWords, MeetingAddress, MeetingsGateway } from "./protocol";

/**
 * What both writers of a meeting share: `convexGateway.ts`, for an app signed in as a person, and `desktopGateway.ts`,
 * which hands each write to the Mac app.
 *
 * ## Every call about a meeting is addressed to the meeting's destination
 *
 * The destination is the first argument of every call, a context and a folder in one value, so the folder can never say
 * one thing and the context another. It is on every call and not only the finalize because the session record lives in
 * the destination context's own bucket: one sent to one context and finalized against another finds nothing.
 *
 * `null` means the recorder's own workspace, for a meeting nobody chose a place for. The Mac app sends it to the
 * context its grant was made for. `createConvexGateway` reaches every context the person is in, so it states the rule:
 * `meetingWorkspaceId(contexts, null)` is `ownPersonalContext`, and somebody who owns none keeps the meeting on the
 * device. Reading `null` as "whatever context this client points at" files a transcript into a shared bucket, and it
 * shipped once.
 */

/**
 * The gateway's origin, from the MCP endpoint the console already shows.
 *
 * `null` when the endpoint is not a URL — a misconfigured self-host — because a
 * guessed origin is a request sent somewhere nobody chose.
 */
export function gatewayOriginFrom(mcpEndpoint: string): string | null {
  try {
    return new URL(mcpEndpoint).origin;
  } catch {
    return null;
  }
}

/**
 * What a finalize says, which is nothing at all when nobody chose a folder.
 *
 * `{}` is the contract's own "no fields", and it is what a meeting with no
 * destination sends — the gateway's default then stands, which is exactly what
 * has always happened, and what the meetings list's one-tap record wants.
 *
 * `folder` is `FinalizeBody`'s own field: `normalizeMeetingFolder` decides what
 * a legal one is, `meetingNotePath` files into it, and a folder the gateway
 * will not file into falls back to the default with `folderRejected` on the ack
 * rather than losing the meeting. This client reads that flag — see
 * `sync.ts` — because a fallback nobody is told about is the same silent wrong
 * destination one layer down.
 *
 * `notePath` on a session is still only ever the gateway's own `written`
 * answer, never the folder this device asked for, so the screens print where
 * the note *is* rather than where it was sent.
 *
 * **When it ended is this device's to say.** The gateway puts its own clock in
 * for a body that does not, so a meeting ended offline read as ending when the
 * connection came back. It goes as the `end` event, not as `endedAt`: a desktop
 * shell up to 0.2.14 reads `endedAt` on a queued finalize as its own meeting
 * and gives up on it after a few minutes.
 */
export function finalizeBody(to: MeetingAddress, session: MeetingSession): Record<string, unknown> {
  return {
    ...(to === null ? {} : { folder: to.kind === "personalInbox" ? INBOX_FOLDER : to.folder }),
    ...(typeof session.endedAt !== "string" ? {} : { events: [{ type: "end", at: session.endedAt }] }),
    ...(session.recordedMs > 0 ? { recordedMs: session.recordedMs } : {}),
  };
}
