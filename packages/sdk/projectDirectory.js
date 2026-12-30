import { normalizePath } from "@context/shared/src/texContract/notePath.cjs";
import { queryNotes } from "./queryNotes.js";

const select = Object.freeze([
  "id", "title", "status", "owner", "assignee", "builder", "area", "priority", "percent",
]);

// The list draws these fields before any detail is opened. Lifecycle
// evidence arrives separately from the workspace-wide project index.
const listFields = Object.freeze([...select, "name", "size", "estimate", "risk", "threads", "prs", "repo",
  "due", "tags", "loop", "parent", "created", "modified", "lead", "blocked", "type", "icon", "color"]);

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
  const fields = view === "list" ? { select: listFields } : { select, diagnose: true };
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
      page = await queryPage({ folder: root, app: "projects", limit: 100, ...fields, ...(cursor ? { cursor } : {}) });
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
