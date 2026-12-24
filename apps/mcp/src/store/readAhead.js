/**
 * A fetch's note read asked beside the store's open, so a fetch is one trip to its workspace object instead of the open
 * and then the read (flag `mcp.fetch-one-hop`, SUPA-274).
 *
 * MCP step trace, production, 2026-12-22 (run 51142242940): every fetch waited for `obj:ws.open` (p50 159 ms) before
 * its tool ran, and 65% then waited for `obj:ws.collab.read` (p50 176 ms) on the same object. The entry point knows the
 * note a `fetch` names before the store opens (`http/mcpRoute.js`), so the open carries the path and the object reads
 * it by path right after its own wait for marks (`workspaceStore/readBeside.js` `readAhead`), as `ws.collab.read` would.
 *
 * Nothing here decides who may see the note. The answer is held for the one session that asked, taken once, and used
 * only by the read that would have asked the object for that same path (`workspaceRouting.js` `readInObject`), which
 * `read_note` asks only for a note this reader may see (`tools/notes/read.js`). Any other read, a different path, an
 * open that took another route, or a read with `start` or `whole`, asks the object as before. Kept in a WeakMap, never
 * on the session: nothing that spreads, logs or copies a session carries it.
 */

import { flagOn } from "../flags.js";

export const FETCH_ONE_HOP_FLAG = "mcp.fetch-one-hop";

const asked = new WeakMap();
const held = new WeakMap();

/** A plain note path, as `fetch` reads it with `read_note`: a Markdown note, no scheme or keyword, no args. */
const NOTE_PATH = /^[^:/\s][^:\n]{0,1020}\.md$/;

/**
 * The note path one JSON-RPC `tools/call` of `fetch` names, or `null`: only a bare id ending `.md`, no `args`, and no
 * other workspace (`context`). Everything else (a search result id, a keyword, args, another context) opens as before.
 */
export function fetchNotePath(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || body.method !== "tools/call") return null;
  const params = body.params;
  if (!params || typeof params !== "object" || params.name !== "fetch") return null;
  const call = params.arguments;
  if (!call || typeof call !== "object" || typeof call.id !== "string") return null;
  for (const key of Object.keys(call)) if (key !== "id") return null;
  const id = call.id.trim();
  if (id !== call.id || !NOTE_PATH.test(id) || id.includes("//") || id.split("/").some((part) => part === "." || part === "..")) return null;
  return id;
}

/** Ask for `body`'s fetch to be read beside `session`'s open, where the flag is on for it. */
export function askReadAhead(session, body) {
  if (!session || typeof session !== "object" || !flagOn(session, FETCH_ONE_HOP_FLAG)) return;
  const path = fetchNotePath(body);
  if (path !== null) asked.set(session, path);
}

/** Forget anything asked or held for `session`: called once its store is open, whichever way it opened. */
export function dropReadAhead(session) {
  if (!session || typeof session !== "object") return;
  asked.delete(session);
  held.delete(session);
}

/** The path asked for `session`, once, or `null`. */
export function readPathOf(session) {
  if (!session || typeof session !== "object") return null;
  const path = asked.get(session);
  asked.delete(session);
  return typeof path === "string" ? path : null;
}

/** Hold the object's answer for `path` for `session`. */
export function holdReadAhead(session, path, answer) {
  if (!session || typeof session !== "object" || typeof path !== "string" || !answer || typeof answer !== "object") return;
  held.set(session, { path, answer });
}

/** The held `{path, answer}` for `session`, once, or `null`. */
export function takeReadAhead(session) {
  if (!session || typeof session !== "object") return null;
  const one = held.get(session);
  held.delete(session);
  return one ?? null;
}
