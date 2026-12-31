import { checkedQuery, fitsQuery } from "../../../../packages/sdk/queryNotes.js";
import { normalizePath } from "../notes/paths.js";
import { canSee, isPlumbing } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { queryExtension } from "../queryExtensions.js";
import { indexCatalog } from "../apps/indexCatalog.js";
import { isFolderRow } from "../workspaceStore/folderRow.js";
import { valueAsked } from "../workspaceStore/matchedQuery.js";
import { QUERY_NOTES, emptyQueryPage } from "../workspaceStore/noteQuery.js";

const unavailable = { error: "note_query_unavailable" };
const invalid = { error: "invalid_query" };

/** Both entry points authenticate before this call. Keep the two existing
 * checks of a folder read: the workspace's current rules and the session's
 * own clearance, before any row can influence a filter, order or cursor. */
export async function runNoteQuery(store, scope, rawFolder, input, privacy, names, columns = indexCatalog.values) {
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
    const surface = privacy == null ? "app" : "mcp";
    const extension = queryExtension(query);
    const sees = path => names === undefined ? canSee(path, scope, access.rules, access.overrides)
      : canSee(path, scope, access.rules, access.overrides, names);
    if (valueAsked(columns, query)) {
      // The object finds the notes by their value and judges each before it
      // counts. The gateway judges all of them again. Anything but a page both
      // sides agree on, and the folder is read as below.
      const found = await client.facts({ ask: "queryNotes", matched: true, folder, query, ...judged, surface });
      if (settledBehind(found)) return unavailable;
      const looked = found?.served === true && Array.isArray(found.page?.rows) && Array.isArray(found.matched) ? new Set(found.matched) : null;
      if (looked && [...looked].every(path => isFolderRow(path, folder + "/") && sees(path)) &&
          found.page.rows.every(row => row.noteId && looked.has(row.path))) return found.page;
    }
    const manifest = await client.rows.manifest({ folder, depth: 1, queryStamp: true, ...judged, surface, app: query.app });
    if (manifest?.error === "query_budget_exceeded") return { error: manifest.error };
    if (!manifest?.served || settledBehind(manifest) || !Array.isArray(manifest.entries)) return unavailable;
    if (manifest.cursor != null) return { error: "folder_too_large" };
    const candidates = [];
    for (const { path, noteId } of manifest.entries) {
      if (!isFolderRow(path, folder + "/") || !sees(path)) continue;
      candidates.push({ path, noteId, ...extension?.candidate(path, sees) });
    }
    if (candidates.length > QUERY_NOTES) return { error: "folder_too_large" };
    if (!candidates.length) return query.cursor ? { error: "stale_cursor" } : emptyQueryPage(query.aggregate);
    if (typeof manifest.stamp !== "string") return unavailable;
    const request = { ask: "queryNotes", stamp: manifest.stamp, folder, candidates, query, ...judged, surface };
    const approved = new Map(candidates.map(row => [row.path, row]));
    let result = await client.facts(request);
    for (let pass = 0; ; pass++) {
      if (!result?.served || settledBehind(result)) return unavailable;
      if (result.error) return { error: result.error };
      const rows = result.page?.rows;
      if (!Array.isArray(rows) || rows.some(r => !r.noteId || approved.get(r.path)?.noteId !== r.noteId)) return unavailable;
      if (pass || !extension || !result.missing?.length || typeof store.get !== "function") return result.page;
      const projections = await extension.projections((path) => store.get(path), approved, rows, result.missing);
      if (projections === null) return unavailable;
      if (!projections.length) return result.page;
      // Recheck the manifest stamp and visibility. Enrichment may shrink
      // a row, but must never admit additional rows on this second pass.
      result = await client.facts({ ...request, query: { ...query, limit: rows.length }, projections });
    }
  } catch {
    return unavailable;
  }
}
