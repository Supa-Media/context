import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { checkedQuery, fitsQuery } from "../../../../packages/sdk/queryNotes.js";
import { normalizePath } from "../notes/paths.js";
import { canSee, isPlumbing } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { lifecycleCandidatesOf } from "../workspaceStore/projectSheets.js";
import { QUERY_NOTES } from "../workspaceStore/noteQuery.js";

const unavailable = { error: "note_query_unavailable" };
const invalid = { error: "invalid_query" };

/** A row is a direct Markdown file or the front of one child folder.
 * The queried folder's own about.md belongs to its parent. */
function isRow(path, prefix) {
  if (!path.startsWith(prefix) || !isNotePath(path) || isPlumbing(path)) return false;
  const rest = path.slice(prefix.length);
  return rest !== "about.md" && (!rest.includes("/") || rest.slice(rest.indexOf("/")) === "/about.md");
}

/** Both entry points authenticate before this call. Keep the two existing
 * checks of a folder read: the workspace's current rules and the session's
 * own clearance, before any row can influence a filter, order or cursor. */
export async function runNoteQuery(store, scope, rawFolder, input, privacy, names) {
  const folder = normalizePath(rawFolder);
  if (!folder || isPlumbing(folder) || folder.startsWith("@")) return invalid;
  let query;
  try {
    query = checkedQuery(input);
    if (!fitsQuery(folder, query)) return invalid;
  } catch {
    return invalid;
  }
  const reader = objectReader(store?.objectReading ?? {});
  if (!reader || reader.judged.scope !== scope) return unavailable;
  const { client, judged, settledBehind } = reader;
  try {
    const access = privacy ?? await loadPrivacyState(store);
    if (access.error) return unavailable;
    const manifest = await client.rows.manifest({ folder, depth: 1, queryStamp: true, ...judged });
    if (!manifest?.served || settledBehind(manifest) || !Array.isArray(manifest.entries)) return unavailable;
    if (manifest.cursor != null) return { error: "folder_too_large" };
    const candidates = [];
    for (const { path, noteId } of manifest.entries) {
      if (!isRow(path, folder + "/")) continue;
      const visible = names === undefined ? canSee(path, scope, access.rules, access.overrides)
        : canSee(path, scope, access.rules, access.overrides, names);
      if (!visible) continue;
      const sheet = query.diagnose && lifecycleCandidatesOf(path)?.paths[0];
      const sheetVisible = sheet && (names === undefined ? canSee(sheet, scope, access.rules, access.overrides)
        : canSee(sheet, scope, access.rules, access.overrides, names));
      candidates.push({ path, noteId, ...(sheetVisible ? { sheetVisible: true } : {}) });
    }
    if (candidates.length > QUERY_NOTES) return { error: "folder_too_large" };
    if (!candidates.length) return query.cursor ? { error: "stale_cursor" } : { kind: "noteQuery", rows: [], nextCursor: null };
    if (typeof manifest.stamp !== "string") return unavailable;
    const result = await client.facts({ ask: "queryNotes", stamp: manifest.stamp, folder, candidates, query, ...judged });
    if (!result?.served || settledBehind(result)) return unavailable;
    if (result.error) return { error: result.error };
    const approved = new Map(candidates.map(({ path, noteId }) => [path, noteId]));
    if (!Array.isArray(result.page?.rows) || result.page.rows.some(r => !r.noteId || approved.get(r.path) !== r.noteId)) return unavailable;
    return result.page;
  } catch {
    return unavailable;
  }
}
