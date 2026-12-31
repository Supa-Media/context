/**
 * `list_meetings` and `read_meeting`. What they say is the Meetings package's (`packages/meetings/server/tools.js`); this
 * decides which notes this caller may see and opens them.
 */

import { listMeetings, readMeeting } from "../../../../packages/meetings/server/tools.js";
import { listAllKeys, probeWithLegacyFallback } from "../notes/storage.js";
import { normalizePath } from "../notes/paths.js";
import { canSee, effectiveVisibility, isPlumbing } from "../privacy/engine.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { factProps } from "../tree/facts.js";
import { everyWorkspace } from "./everyWorkspace.js";
import { toolError, toolText } from "./results.js";

/** Every other workspace is opened the way `search_notes` everywhere opens it (`tools/search.js`): under the person's role there, its own tree and its own rules, and one that cannot be read right now is left out, never guessed at. */
export function toolListMeetings(store, scope, rules, overrides, args = {}) {
  return listMeetings(args, {
    everyWorkspace: (ask) => everyWorkspace(store, scope, rules, overrides, (...where) => ask(placeOf(...where))),
    answer: toolText,
    refuse: toolError,
  });
}

/** One workspace's notes, only those this caller may see: filtered before anything else is asked of them. */
function placeOf(store, scope, rules, overrides) {
  return {
    // The whole tree in one answer where it is held: read page by page, a large workspace would pass an app's limit of
    // requests in one call (`apps/budget.js`).
    notes: async () =>
      (store.treeKeys ? await store.treeKeys() : (await listAllKeys(store, "")).map(({ key }) => key))
        .filter((key) => key.endsWith(".md") && !isPlumbing(key) && canSee(key, scope, rules, overrides)),
    facts: (paths) => factProps(store, paths),
  };
}

export function toolReadMeeting(store, scope, rules, overrides, args) {
  return readMeeting(args, {
    pathOf: normalizePath,
    open: (path) => openMeeting(store, scope, rules, overrides, path),
    answer: toolText,
    refuse: toolError,
  });
}

async function openMeeting(store, scope, rules, overrides, path) {
  // Both questions asked, then decided, so the refusal for a note being held
  // back costs what the refusal for an absent one costs; on metadata, so no
  // unreadable body is pulled in to refuse. `toolReadNote` argues it in full.
  const seen = canSee(path, scope, rules, overrides);
  const present = await probeWithLegacyFallback(store, path);
  if (!seen || !present) return null;
  const object = await getWithLegacyFallback(store, path);
  if (!object) return null;
  return { text: await object.text(), etag: object.etag, visibility: effectiveVisibility(path, rules, overrides) };
}
