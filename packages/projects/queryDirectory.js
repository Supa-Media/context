import { isNotePath } from "../shared/src/texShared/fileKinds.cjs";
import { decodeSegment, normalizePath } from "../shared/src/texContract/notePath.cjs";
import { createReadBudget, isNoteRowPath, readNoteRows } from "../sdk/readNoteRows.js";
import { noteViewQuery } from "../sdk/app.js";
import { projectsApp } from "./manifest.js";

/** The caller supplies the signed-in notes.query adapter. Only the
 * controller asks for visible lifecycle evidence. */
export async function queryProjects(queryPage, folder, view = "controller", budget) {
  const projection = noteViewQuery(projectsApp, view);
  return readNoteRows(queryPage, {
    folder, limit: 100, ...projection, ...(view === "controller" ? { diagnose: true } : {}),
  }, budget);
}

export { projectDirectoryIndex } from "./workspace.js";

function visiblePath(path) {
  return typeof path === "string" && normalizePath(path) === path && !path.startsWith("@") &&
    !path.split("/").some(part => decodeSegment(part).startsWith("."));
}

/** Use only the signed-in folder and workspace projections. A refused or
 * over-budget read must never be replaced by a broader read. */
export async function readController(source, { folder, project, include }, budget, { groupFor, diagnoseProject }) {
  // Charge even rows repeated in both the folder and workspace projections.
  budget ??= createReadBudget({ rows: 4000, bytes: 6 * 1024 * 1024 });
  const root = normalizePath(folder);
  if (!visiblePath(root) || (root !== folder && root + "/" !== folder)) throw new TypeError("Expected a folder path");
  if (project !== undefined && (!visiblePath(project) || !isNotePath(project))) throw new TypeError("Expected a project path");
  let notes = [];
  let fallback = false;
  const queryRoot = !project || isNoteRowPath(project, root);
  if (queryRoot) {
    try {
      notes = await queryProjects(input => source.queryNotes(input), root, "controller", budget);
    } catch (err) {
      if (err?.message !== "incomplete_properties" || !source.loadProjects) throw err;
      fallback = true;
    }
  }

  if (fallback || !queryRoot || !project) {
    let visible = null;
    if (source.loadProjects) {
      budget.attempt();
      visible = await source.loadProjects();
    }
    if (visible === null) {
      if (fallback || !queryRoot) throw new Error("project_index_unavailable");
      fallback = true;
    } else {
      if (!Array.isArray(visible)) throw new Error("project_index_unavailable");
      if (visible.length > 2000) throw new Error("query_budget_exceeded");
      budget.account(visible);
      const seen = new Set(notes.map(note => note.noteId));
      const paths = new Set();
      const ids = new Set();
      for (const note of visible) {
        if (!visiblePath(note?.path) || ids.has(note.noteId) ||
            typeof note.noteId !== "string" || !note.noteId.trim() || !note.properties ||
            typeof note.properties !== "object" || Array.isArray(note.properties) || paths.has(note.path)) {
          throw new Error("project_index_unavailable");
        }
        paths.add(note.path);
        ids.add(note.noteId);
        if (project && note.path !== project) continue;
        // The query alone speaks for its layer, even if a path disappeared.
        if (!fallback && isNoteRowPath(note.path, root)) continue;
        if (seen.has(note.noteId)) continue;
        seen.add(note.noteId);
        const sheet = note.lifecycle;
        notes.push({
          noteId: note.noteId, path: note.path, properties: note.properties,
          diagnosis: diagnoseProject(note.properties, sheet?.own && !sheet.sealed ? sheet.text : null),
        });
      }
      if (fallback && !notes.length) throw new Error("incomplete_properties");
    }
  }

  const rows = notes.filter(note => (!project || note.path === project) && include(note)).map(note => ({
    properties: note.properties,
    noteId: note.noteId,
    path: note.path,
    title: String(note.properties.title || note.properties.id || note.path),
    diagnosis: note.diagnosis ?? diagnoseProject(note.properties, null),
  }));
  rows.sort((a, b) => groupFor(a.diagnosis.state) - groupFor(b.diagnosis.state) || a.title.localeCompare(b.title));
  return { rows, fallback };
}
