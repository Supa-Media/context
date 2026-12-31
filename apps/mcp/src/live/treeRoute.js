/**
 * `GET /presence/tree` — the app's live file tree, kept by the workspace's object
 * (`workspaceStore/treeSockets.js`; decided by the owner, 2026-11-01).
 *
 * ## It authorizes like `/presence`, and the client names nothing that matters
 *
 * Same token (the console grant, behind a one-use ticket offered as a
 * subprotocol: `live/ticket.js`), same session, same role clamp. The **workspace** is the one the
 * grant resolved to, never one the URL names beyond the slug selector the
 * session already checked. The **reader** (scope, group names, deadline) is
 * written here into one header on a request built from nothing, so no header
 * the client sent (its own `x-tree-reader` above all) reaches the object.
 * The client names only folders to watch, and every folder is judged at the
 * reader's clearance inside the object.
 *
 * ## Members only, as the console's tree is
 *
 * The Convex tree asks `resolveFileAccess` for `member` at least. A grant that
 * reads by somebody else's rules (a Tex guest chat, a pinned guest: their
 * markers, `readsByOtherRules`) is refused here rather than judged by the
 * members' rules. A row's token (`@#<noteId>`) is a member's own name for a
 * note shared to them by name or a Tex chat home they are in, and is carried
 * to the object (2026-11-02: refusing every `@#` name sent anyone holding one
 * to the Convex tree, and the person object's session, which held none, hid
 * every chat home).
 *
 * ## A socket lives at most five minutes
 *
 * Then the object closes it (`TREE_CLOSE_REAUTH`) and the app reconnects
 * through here, so a membership taken away or a grant revoked stops the feed
 * within that time; a rule change reaches open sockets at once.
 */

import { TREE_READER_HEADER } from "../workspaceStore/treeSockets.js";
import { TREE_PROTOCOL, TREE_SOCKET_MAX_MS, TREE_SOCKET_PATH } from "../../../../packages/shared/src/treeFrames.cjs";
import { ownIdentity } from "../http/ownMac.js";
import { openReaderSocket } from "./readerSocket.js";

export { TREE_SOCKET_PATH };

const SOCKET = Object.freeze({
  path: TREE_SOCKET_PATH,
  objectPath: "/tree",
  header: TREE_READER_HEADER,
  protocol: TREE_PROTOCOL,
  maxMs: TREE_SOCKET_MAX_MS,
  unavailable: "tree_unavailable",
  // The owner of a workspace kept on a Mac hears that it changed (`workspaceStore/macLive.js`).
  who: (session) => (ownIdentity(session, session.workspaceId) === null ? {} : { ownMac: true }),
});

/** Checked and opened by `readerSocket.js`. A deployment without workspace objects says so; the app reads Convex. */
export const handleTree = (request, env, address, deps) => openReaderSocket(request, env, address, SOCKET, deps);
