/**
 * The comment email digest from an agent (projects/doc-collaboration, part 1d): `write { action: "comment" }` with
 * `email_on` / `email_off` / `email_status` turns this person's digest on or off in this workspace, or says how it is,
 * and `read` marks a note's comments (one thread, or all) as read, so the digest never mails them. The same calls the
 * app makes through `/files/comments` (`http/commentsRoute.js`), asked of the workspace object for the signed-in person
 * only (`store/objectComments.js`): a bot's connection has no inbox to email.
 */

import { toolError, toolText } from "../results.js";
import { readerOf } from "../../store/objectComments.js";

export const EMAIL_ACTIONS = new Set(["email_on", "email_off", "email_status"]);

const RULES = "at most one email every 4 hours plus an end-of-day roundup, nothing 9 PM to 8 AM in your time zone, only comments still unread";

function describe(answer) {
  if (!answer.enabled) return "comment emails are off for you in this workspace";
  return `comment emails are on for you in this workspace (${RULES}; time zone ${answer.timeZone ?? "from your account"})`;
}

/** Turn this person's comment email on or off, or read it back. */
export async function commentEmailSetting(store, request) {
  if (typeof store.objectComments?.email !== "function") return toolError("comment emails aren't available in this workspace yet");
  const reader = readerOf(store.actor);
  if (reader.userId === undefined || reader.handle === undefined) return toolError("comment emails are a person's own: this connection has no signed-in person");
  if (request.time_zone !== undefined && typeof request.time_zone !== "string") return toolError("comment.time_zone is an IANA zone, such as Europe/London");
  const enabled = request.action === "email_on" ? true : request.action === "email_off" ? false : undefined;
  const answer = await store.objectComments.email(reader, { enabled, ...(typeof request.time_zone === "string" ? { timeZone: request.time_zone } : {}) });
  if (answer === null) return toolError("comment emails aren't available in this workspace yet");
  if (answer.ok !== true) return toolError(request.time_zone !== undefined ? "not changed: comment.time_zone is not a time zone this server knows (use an IANA name, such as America/Chicago)" : "not changed: comment emails could not be set for this connection");
  return toolText(`comment: ${describe(answer)}`);
}

/** The person read this note's comments (one thread, or every one) in the app or here: the digest leaves them out. */
export async function readCommentsMark(store, path, thread) {
  if (typeof store.objectComments?.read !== "function") return toolError("comment emails aren't available in this workspace yet");
  const reader = readerOf(store.actor);
  if (reader.userId === undefined) return toolError("this connection has no signed-in person to mark read for");
  const answer = await store.objectComments.read(reader, path, typeof thread === "string" ? thread : null);
  if (answer === null) return toolError("comment emails aren't available in this workspace yet");
  if (answer.found !== true) return toolError("not found");
  return toolText(`comment: marked ${answer.read ?? 0} comment item${answer.read === 1 ? "" : "s"} on ${path} read; email will not repeat ${answer.read === 1 ? "it" : "them"}`);
}
