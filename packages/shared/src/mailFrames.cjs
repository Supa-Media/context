"use strict";
/**
 * Agent Mail's live update (SUPA-292): the frames the open page and the workspace object exchange, read by the
 * gateway, the object and the app, so it is CommonJS with its types beside it, as `treeFrames.cjs` is.
 *
 *   page → { t: "watch" }
 *        ← { t: "mail", chat, thread, at, what: "message" | "state" | "seen" }
 *        ← { t: "asks", counts: { you, directs, team } }
 *        ↔ { t: "ping" } / { t: "pong" }
 *        ← { t: "not_served" }
 *
 * A frame says which thread changed and never carries a message's words: the page asks for the thread through a
 * read, where access is checked.
 */

/** The subprotocol the socket speaks, offered beside its one-use ticket (`live/ticket.js`). */
const MAIL_PROTOCOL = "context.mail";
/** The gateway path the app connects to, beside the tree's. */
const MAIL_SOCKET_PATH = "/presence/mail";
/** What a `mail` frame can report. */
const MAIL_CHANGES = Object.freeze(["message", "state", "seen"]);

module.exports = { MAIL_PROTOCOL, MAIL_SOCKET_PATH, MAIL_CHANGES };
