/**
 * Tells an owner's open windows that a workspace on a Mac changed, so they read it again
 * (`docs/decisions/gateway-protocol/local-workspace-reach.md`, "Live updates").
 *
 * The app opens the socket it opens for any workspace (`GET /presence/tree`, `live/treeRoute.js`). This object holds
 * none of the notes, so it sends no listing: only the change signal (`head`), and the window asks the Mac what is there
 * now. A signal says whether a note's words or the list of files changed, and nothing else: no name, path or id.
 *
 * Owners alone. When something changed is itself a fact, and only the Mac could say whether a member may see what did.
 */
import { decodeClientFrame, headFrame, macHead, notServedFrame, pongFrame, TREE_CLOSE_NOT_SERVED, TREE_CLOSE_REAUTH, TREE_SOCKET_MAX_MS } from "../../../../packages/shared/src/treeFrames.cjs";
import { ACCESS_HOMES } from "./access.js";
import { readerOf, TREE_READER_HEADER } from "./treeSockets.js";

const TAG = "mac-live";
const MAX_SOCKETS = 64;

/** What a command that landed changed: a note's words, the list of files, or nothing anybody else sees yet. */
export const macChange = (op) => (["save", "answers_save"].includes(op) ? "note" : ["create", "move", "trash", "file_keep", "arrange", "sort", "icon"].includes(op) ? "tree" : null);

export function macLive(state, store, deps = {}) {
  const now = deps.now ?? (() => Date.now());
  const held = (ws) => {
    try {
      const facts = ws.deserializeAttachment();
      return facts?.macLive === true ? facts : null;
    } catch {
      return null;
    }
  };
  const close = (ws, code, reason) => {
    try {
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  };
  const open = () => state.getWebSockets(TAG).filter((ws) => ws.readyState === undefined || ws.readyState === 1);
  const owns = (actor) => store.members.home() !== ACCESS_HOMES.OBJECT || store.members.member(actor)?.role === "owner";
  /** Still an owner here, on a sign-in checked lately; else closed, and the app asks the gateway again. */
  const current = (ws) => {
    const facts = held(ws);
    return (facts !== null && facts.deadline > now() && owns(facts.actor)) || (close(ws, TREE_CLOSE_REAUTH, "reauthorize"), false);
  };

  /** The reader the gateway named as this Mac workspace's owner, or null: anybody else is the ordinary tree's. */
  const ownerIn = (request) => {
    const raw = request.headers.get(TREE_READER_HEADER);
    const reader = readerOf(raw);
    return reader?.userId !== undefined && JSON.parse(raw).ownMac === true ? reader : null;
  };

  return {
    wants: (request) => ownerIn(request) !== null,
    accept(request) {
      const reader = ownerIn(request);
      const pair = deps.pair?.() ?? new WebSocketPair();
      const server = pair[1];
      // An owner no longer, by this object's own list, before their sign-in says so: told to wait, not to dial again at once.
      const refused = !owns(reader.userId) || open().filter(current).length >= MAX_SOCKETS;
      state.acceptWebSocket(server, [TAG]);
      server.serializeAttachment({ macLive: true, actor: reader.userId, deadline: Math.min(reader.deadline, now() + TREE_SOCKET_MAX_MS) });
      if (refused) {
        server.send(notServedFrame());
        close(server, TREE_CLOSE_NOT_SERVED, "not served");
      }
      return deps.upgraded?.(pair[0]) ?? new Response(null, { status: 101, webSocket: pair[0] });
    },
    owns: (ws) => held(ws) !== null,
    message(ws, raw) {
      if (!current(ws)) return;
      const frame = decodeClientFrame(typeof raw === "string" ? raw : null);
      if (frame === null) return close(ws, 1008, "bad frame");
      // The first signal after connecting stands for whatever was missed while there was no socket.
      ws.send(frame.t === "ping" ? pongFrame() : headFrame(macHead("tree")));
    },
    /** Something landed. `kind` is `macChange`'s answer. */
    changed(kind) {
      if (kind !== "note" && kind !== "tree") return;
      const frame = headFrame(macHead(kind));
      for (const ws of open()) {
        if (!current(ws)) continue;
        try {
          ws.send(frame);
        } catch {
          // Gone: it reads everything again when it is back.
        }
      }
    },
  };
}
