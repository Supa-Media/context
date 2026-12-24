/**
 * A NOTE LINK TEX TEXTS IS SIGNED AT THE DOOR (Dev, 2026-11-29: "Gateway signs at the door").
 *
 * A link Tex texts carries the note's name and a key (`?t=&k=`, `packages/shared/src/texShared/notePreview.cjs`), so
 * the card iMessage draws says the note's name instead of "A note in Context"
 * (`docs/decisions/privacy-and-sharing/note-link-previews.md`). The key is an HMAC under the gateway's secret. In
 * Tex's own Worker there is no such secret, and none is given to it (non-negotiable 1, owner exception #17 names
 * five model settings and nothing more), so its links went out unsigned.
 *
 * So the door signs: a successful `read_note` or `write_note` on one of Tex's own grants answers with
 * `_meta.preview = { slug, path, title, k }`, the key for the note that call read or wrote, its title from that
 * call's own text, as `agent/noteLinks.js` would have made it in-process. Tex keeps it beside the plain link and
 * swaps it in when it texts that exact link. Nothing is signed that the call did not read or write, and a caller
 * that is not Tex's gets nothing.
 */

import { noteTitleOf, previewKey, previewSigningKey } from "../../../../packages/shared/src/texShared/notePreview.cjs";
import { isTexOwnClient } from "../../../../packages/shared/src/texContract/texClients.cjs";

const WRITTEN = /^written: (.+?) \(etag /;
const READ = /^(etag: [^\n]*\npath: ([^\n]+))/;
const PATH_NAMED = /^@([a-z0-9][a-z0-9-]*)\//i;

/** The workspace a call named, else the session's own, as `agent/noteLinks.js` `slugFor` names it. */
function slugOf(args, contexts) {
  const named = typeof args?.context === "string" ? args.context.trim().replace(/^@/, "") : "";
  if (named !== "") return named;
  for (const field of ["path", "id", "note"]) {
    const match = typeof args?.[field] === "string" ? PATH_NAMED.exec(args[field].trim()) : null;
    if (match) return match[1];
  }
  const own = (contexts || []).find((entry) => entry?.current)?.name;
  const slug = typeof own === "string" ? own.trim().replace(/^@/, "") : "";
  return slug !== "" ? slug : null;
}

/** The note's path and text the call read or wrote, or null for any other answer. */
function noteOf(name, args, text) {
  if (name === "write_note") {
    const match = WRITTEN.exec(text);
    if (!match) return null;
    const whole = typeof args?.content === "string" && args?.section === undefined && args?.edits === undefined;
    return { path: match[1], text: whole ? args.content : null };
  }
  if (name === "read_note" && args?.mail === undefined) {
    const match = READ.exec(text);
    return match ? { path: match[2], text: text.slice(match[0].length) } : null;
  }
  return null;
}

/**
 * The preview mark for one call's answer, `{ slug, path, title, k }`, or null: not one of Tex's grants, not a
 * successful read or write of a note, no secret, or no title.
 *
 * The call is `{ name, arguments }`, as the door reads it off the request (`texMcpDoor.js` `readCall`, `texMcpBatch.js`
 * `entryOf`). Read as `args` it was always undefined, so the workspace a call named was never seen: a note in any other
 * workspace was signed under the session's own, Tex refused that key, and its link unfurled as "A note in Context"
 * (2026-12-22).
 */
export async function previewMarkFor({ name, arguments: args }, result, session, { env, contexts }) {
  if (!isTexOwnClient(session?.actorClientId) || result?.isError === true) return null;
  const first = result?.content?.[0];
  if (typeof first?.text !== "string") return null;
  const note = noteOf(name, args, first.text);
  const slug = note === null ? null : slugOf(args, contexts);
  if (note === null || slug === null) return null;
  try {
    const title = noteTitleOf(note.path, note.text);
    if (typeof title !== "string" || title === "") return null;
    const key = await previewSigningKey(env?.GATEWAY_SECRET);
    if (key === null) return null;
    return { slug, path: note.path, title, k: await previewKey(key, { slug, path: note.path, title }) };
  } catch {
    // A link without its key unfurls as it always did.
    return null;
  }
}
