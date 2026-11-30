/**
 * `tex_setup`: A NOTE OF TEX'S SETUP IN THE PINNED WORKSPACE, READ BY CONTEXT, NEVER BY TEX.
 *
 * Every Tex turn reads its setup, its modules, its job setups and its skills from `@context-lc` (`ai/...`), through
 * Tex's own read-only door to the pin first (`http/pinnedDoors.js` `store.openPinnedSetup`), the person's own reach
 * there as the fallback (`Supa-Media/tex:tex/gateway/agent/production.js` `readInPin`). Tex opened those stores itself; now
 * it names the note and Context reads it the same way, with the same function orient's global note uses
 * (`orient/globalNote.js` `readPinnedSetupNote`):
 *
 *   - `read`: `{ path }` → `{ text }`, the note's words, or `text: null` for every way it can be missing (absent,
 *     held back, unreachable, no pinned workspace). Tex shapes it.
 *
 * What holds it:
 *
 *   - Only Tex's own code reaches this action (`callTexAction` in `session.js`, the Tex service's door), never a
 *     model's tool call: it is not in the registry, so `callToolForSession` answers it as an unknown tool.
 *   - It reads only through the doors the session's store already carries; no argument names a workspace, a person or
 *     a store, and `canSee` at the reader's clearance in the pin decides every note, as before.
 *   - `path` is one note under `ai/`, the folder Tex's setups live in, never plumbing and never `..`; anything else is
 *     refused before any store is opened.
 */

import { readPinnedSetupNote } from "../orient/globalNote.js";
import { isNotePath } from "../../../../packages/shared/src/texShared/fileKinds.cjs";
import { normalizePath } from "../notes/paths.js";
import { isPlumbing } from "../privacy/engine.js";
import { toolError } from "./results.js";
import { contextsFor } from "../context/identity.js";

export const TEX_SETUP_TOOL = "tex_setup";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify({ found: data.text !== null }) }], structuredContent: data });

/** Whether `path` is one of Tex's setup notes: a note under `ai/`, as it is written, never plumbing. */
export function setupPath(path) {
  return typeof path === "string" && path.startsWith("ai/") && !path.split("/").includes("..") && normalizePath(path) === path && isNotePath(path) && !isPlumbing(path);
}

/** One `tex_setup` call: `{ op: "read", path }`. */
export async function texSetup(args, store, session) {
  const given = isObject(args) ? args : {};
  if (given.op !== "read" || Object.keys(given).some((name) => name !== "op" && name !== "path") || !setupPath(given.path)) {
    return toolError(`${TEX_SETUP_TOOL} reads one note of Tex's setup: pass op read and a path under ai/, then try again.`);
  }
  // A grant with no setup door of its own (the console's, for a try) reads through its own reach, as `/mcp` lays it on
  // the request's store (`mcp/handlers.js`): this store is this one call's.
  if (store.contexts === undefined) store.contexts = contextsFor(session);
  return ok({ text: await readPinnedSetupNote(store, session, given.path, (text) => text) });
}
