import { normalizePath } from "../shared/src/texContract/notePath.cjs";
import { queryNotes } from "../sdk/queryNotes.js";
import { noteViewQuery } from "../sdk/app.js";
import { projectsApp } from "./manifest.js";

// notes.query returns one level. Reject a broken page as a unit so that an
// unexpected path or missing identity cannot silently shrink the directory.
function isProjectRow(row, prefix) {
  if (!row || typeof row.noteId !== "string" || !row.noteId.trim() ||
      typeof row.path !== "string" || !row.path.startsWith(prefix) || normalizePath(row.path) !== row.path ||
      !row.properties || typeof row.properties !== "object" || Array.isArray(row.properties)) return false;
  const name = row.path.slice(prefix.length);
  if (name.startsWith(".") || name === "about.md") return false;
  return /^[^/]+\.md$/i.test(name) || /^[^/]+\/about\.md$/.test(name);
}

/** Collect a complete folder snapshot. The caller supplies its signed-in
 * notes.query adapter and decides which workspace project IDs are eligible. */
export async function queryProjects(queryPage, folder, view = "controller") {
  const projection = noteViewQuery(projectsApp, view);
  const fields = view === "controller" ? { ...projection, diagnose: true } : projection;
  const { folder: root } = queryNotes.request({ folder });
  if (normalizePath(root) !== root) throw new TypeError("Expected a folder path");
  const rows = [];
  const seen = new Set();
  let cursor;
  let restarted = false;
  let retries = 0;
  for (;;) {
    let page;
    try {
      page = await queryPage({ folder: root, limit: 100, ...fields, ...(cursor ? { cursor } : {}) });
    } catch (error) {
      if (error?.message === "retry_query" && retries++ < 2) continue;
      if (error?.message !== "stale_cursor" || !cursor || restarted) throw error;
      // A move, edit or change in visibility invalidates every earlier page.
      restarted = true;
      retries = 0;
      cursor = undefined;
      rows.length = 0;
      seen.clear();
      continue;
    }
    if (page?.kind !== "noteQuery" || !Array.isArray(page.rows)) {
      throw new Error(typeof page?.error === "string" ? page.error : "note_query_unavailable");
    }
    for (const row of page.rows) {
      if (!isProjectRow(row, root + "/") || seen.has(row.noteId)) throw new Error("Invalid note page");
      seen.add(row.noteId);
      rows.push(row);
    }
    if (page.nextCursor === null) return rows;
    if (!page.rows.length || typeof page.nextCursor !== "string" || !page.nextCursor || page.nextCursor === cursor) {
      throw new Error("Invalid cursor");
    }
    retries = 0;
    cursor = page.nextCursor;
  }
}
