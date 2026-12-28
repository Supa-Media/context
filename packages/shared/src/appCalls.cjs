"use strict";
/**
 * The gateway routes the app calls, by the fixed names its load times are logged under
 * (docs/decisions/observability/app-timings.md). One list for both sides: the app names a call by it before anything
 * leaves the device, and the gateway keeps only names it holds, so an address (a workspace, a path) is never logged.
 */

/** What a person does on Agent Mail, each told apart from its reads (`MAIL_ACTS` in the gateway's `mailActRoute.js`). */
const MAIL_ACT_NAMES = Object.freeze(["start", "group", "reply", "accept", "close", "hand", "rename", "seen", "pin", "mute", "later", "closeAsks", "answerAsk", "reopen"]);

const PATHS = Object.freeze([
  "/agent-activity", "/app/bots/run", "/app/search", "/approvals", "/collaboration",
  "/files/area-routines", "/files/attachment", "/files/bot-stores", "/files/comments", "/files/copy", "/files/data-sync", "/files/duplicate",
  "/files/folder-notes", "/files/lifecycle-unknown", "/files/mail",
  "/files/metrics", "/files/move", "/files/org-live", "/files/phones", "/files/position-mail", "/files/project-authority", "/files/projects",
  "/files/read", "/files/read-many", "/files/restore", "/files/seat", "/files/trash", "/files/trash-list", "/files/tree",
  "/files/visibility", "/files/write",
  "/machines/app/answer", "/machines/app/disconnect", "/machines/app/lend", "/machines/app/list", "/machines/app/set",
  "/machines/app/unlend", "/meetings/summary", "/presence/ticket",
  "/tex/app-chat", "/tex/computer", "/tex/note-run", "/tex/note-runs", "/tex/page", "/tex/page/act", "/tex/page/contacts",
  "/tex/page/job", "/tex/page/ledger", "/tex/page/list",
]);
const KNOWN = new Set(PATHS);

/** Every name a call can be logged under. */
const APP_CALLS = Object.freeze([...PATHS.map((path) => path.slice(1)), "collaboration:save", ...MAIL_ACT_NAMES.map((act) => `files/mail:${act}`)]);

/** A request path's fixed name (`/@nora/files/read` is `files/read`), or null for one not listed. */
function appCallOf(pathname) {
  if (typeof pathname !== "string") return null;
  const path = pathname.replace(/^\/@[^/]+(?=\/)/, "");
  return KNOWN.has(path) ? path.slice(1) : null;
}

module.exports = { APP_CALLS, MAIL_ACT_NAMES, appCallOf };
