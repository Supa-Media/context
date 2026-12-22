/**
 * A note's stored Markdown, read for the gateway's own read-only use, in the shape `readNoteForGateway` answers
 * (`tools/dispatch.js`): `{content: [{text: "etag: …\npath: …"}], opened: {path, text, encrypted}}`, or a `not found`
 * error. No editing history is read.
 *
 * Why (SUPA-274, MCP step trace, production, 2026-12-22 18:56Z): every `read_note` in an object-home workspace is a
 * `ws.collab.read`, which replays the note's editing history. The org chart an orient asks for in the background (the
 * area seats' delegate lookup and a check-in's mail routing, `http/requestStore.js` `mailPositionChart`) and a runner's
 * review pass (`decisionSweep.js`) read every position note, every area's about.md and each project's lifecycle sheet
 * that way: `obj:ws.collab.read` in 22% of orients, p50 6.4 s summed per request. Those reads only need the front
 * matter and the CSV, which the stored Markdown holds.
 *
 * The same privacy rule as `read_note`: a path this caller may not see is "not found", as a missing one is, and an
 * encrypted note is opened with this request's key or refused. The etag is the stored object's. For a lifecycle sheet
 * (a `.csv`, which never has editing history) that is exactly the etag `read_note` gives, so a decision's id, which
 * hashes it, is unchanged. For a position note it can differ from `read_note`'s document etag, so only callers that
 * write nothing and hand no etag to a client use this (`MARKDOWN_READS_FLAG`, set by the gateway's internal callers
 * alone, never by an argument).
 */

import { loadPrivacyState } from "../privacy/state.js";
import { canSee } from "../privacy/engine.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { openStoredNote } from "../notes/sealing.js";
import { toolError, toolText } from "../tools/results.js";

/** The rollback switch: `off` sends these reads back through `read_note`. */
export const MARKDOWN_READS_FLAG = "mcp.authority-markdown-reads";

export async function readMarkdownForGateway(store, scope, path) {
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return toolError("privacy manifest invalid");
  if (!canSee(path, scope, privacy.rules, privacy.overrides)) return toolError("not found");
  const object = await getWithLegacyFallback(store, path);
  if (!object || typeof object.text !== "function" || typeof object.etag !== "string") return toolError("not found");
  const opened = await openStoredNote(store, await object.text());
  if (!opened.ok) return toolError("not found");
  const answer = toolText(`etag: ${object.etag}\npath: ${path}\n\n${opened.text}`);
  return Object.defineProperty(answer, "opened", { value: { path, text: opened.text, encrypted: opened.encrypted }, enumerable: false });
}
