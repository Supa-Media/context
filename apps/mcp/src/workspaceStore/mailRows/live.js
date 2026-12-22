/**
 * Agent Mail's live update (SUPA-292, "Make Agent Mail live"): one hibernating socket per open page, built as the
 * file tree's is (`../treeSockets.js`). A frame says which thread changed and never carries a message's words; it
 * goes only to a reader who may see that thread's note.
 *
 *   page → { t: "watch" }
 *        ← { t: "mail", chat, thread, at, what: "message" | "state" | "seen" }
 *        ← { t: "asks", counts: { you, directs, team } }
 *        ↔ { t: "ping" } / { t: "pong" }
 *        ← { t: "not_served" }
 *
 * The base holds only the shape: no socket is accepted until this lands.
 */

/** The object path a mail socket connects to, beside the tree's. */
export const MAIL_SOCKET_PATH = "/mail";

export function mailSockets(_state, _sql, _store, _deps = {}) {
  return {
    /** The upgrade's answer. The gateway's route has already checked who is asking, as the tree's has. */
    accept: (_request) => new Response(null, { status: 404 }),
    /** A change from the writer (`seams.js` `changed`). */
    changed(_change) {},
    /** Access may have changed (a tree change, a home change): judge every open socket's reader again. */
    recheck() {},
    /** Whether `ws` is one of these sockets, for the object's `webSocketMessage` and `webSocketClose`. */
    owns: (_ws) => false,
    message(_ws, _data) {},
    closed(_ws) {},
  };
}
