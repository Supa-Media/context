/**
 * Reads the workspace object answers by path beside something else: a note with its clocks (`ws.collab.read`), and a
 * fetch's note beside the open (`ws.open`). Both are `collabRead.js` reads; this file adds what rides with them.
 */

import { serveCollabRead } from "./collabRead.js";

/**
 * A note read by its path, with its clocks beside the text (`dateFacts.js` `dates`, clocks only): the read's date
 * header lines without a second call (`notes/addedDates.js`). The reader was judged before the read was asked.
 */
export function withReadClocks(store, fields, answer) {
  if (answer?.served !== true || !answer.markdown || fields?.byPath !== true || typeof fields.path !== "string" || typeof store.facts?.dates !== "function") return answer;
  try {
    const dates = store.facts.dates({ path: fields.path, clocksOnly: true }, () => true)?.dates;
    return dates ? { ...answer, clocks: { created: dates.created ?? null, saved: dates.saved ?? null } } : answer;
  } catch {
    return answer;
  }
}

/**
 * A fetch's note read beside the open that every call makes first (flag `mcp.fetch-one-hop`, `store/readAhead.js`):
 * the open waits for marks, then the note is read by path exactly as `ws.collab.read` reads it, so a fetch is one trip
 * to this object, not the open and then the read (MCP step trace, production, 2026-12-22: `obj:ws.open` 159 ms on every
 * fetch, then `obj:ws.collab.read` 176 ms). Only for a member this object opened, not behind, and only the read: who
 * may see the note is still judged by the gateway, which uses the answer only where its own read would have asked.
 */
export async function readAhead(store, binding, behind, fields) {
  const path = fields?.read?.path;
  if (behind || binding?.member !== true || typeof path !== "string" || path === "" || path.length > 1024) return null;
  try {
    return withReadClocks(store, { path, byPath: true }, await serveCollabRead(store, { path, byPath: true }));
  } catch {
    return null;
  }
}
