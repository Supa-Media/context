import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { checkedQuery, fitsQuery } from "../../../../packages/sdk/queryNotes.js";
import { normalizePath } from "../notes/paths.js";
import { canSee, isPlumbing } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { isEncryptedNote } from "../encryption.js";
import { drawnSheet, lifecycleCandidatesOf } from "../workspaceStore/projectSheets.js";
import { QUERY_NOTES, emptyQueryPage } from "../workspaceStore/noteQuery.js";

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
    const surface = privacy == null ? "app" : "mcp";
    const manifest = await client.rows.manifest({ folder, depth: 1, queryStamp: true, ...judged, surface, app: query.app });
    if (manifest?.error === "query_budget_exceeded") return { error: manifest.error };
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
      if (pass || !query.diagnose || !result.missing?.length || typeof store.get !== "function") return result.page;
      // Only the internal facts reply can request a fallback. Derive its path
      // again from the session-approved project, never from a caller's input.
      const pending = result.missing;
      if (pending.length > 8 || pending.some(m => !approved.get(m.path)?.sheetVisible ||
          !rows.some(r => r.path === m.path) || !m.etag)) return unavailable;
      const copies = await Promise.all(pending.map(async ({ path, etag }) => {
        try {
          const sheet = await store.get(lifecycleCandidatesOf(path).paths[0]);
          if (sheet?.etag !== etag || sheet.size > 512 * 1024) return null;
          const raw = await sheet.text();
          if (typeof raw !== "string" || raw.length > 512 * 1024 || isEncryptedNote(raw)) return null;
          const text = drawnSheet(raw);
          return text.length <= 48000 ? { path, etag, text } : null;
        } catch {
          return null;
        }
      }));
      const projections = copies.filter(Boolean);
      if (!projections.length) return result.page;
      // Recheck the same manifest stamp, visibility and sheet versions.
      // Do not admit unread rows if another sheet warms or a diagnosis shrinks.
      result = await client.facts({ ...request, query: { ...query, limit: rows.length }, projections });
    }
  } catch {
    return unavailable;
  }
}
