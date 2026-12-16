/**
 * The app's half of the auto-done sync (Seyi, 2026-12-09, via Grok Bot; @supa areas/operations/notes/auto-done-sync-spec.md):
 * after Approve, Skip or Start lifecycle saves a project's `lifecycle.csv`, a sheet with no open step left marks the
 * project's front note `status: finished` with the day. The rule itself is the gateway's (`apps/mcp/src/projects/lifecycleFinish.js`),
 * so an agent's save of the sheet and a press here write the same two lines: never archived, never over a status already
 * in the Done group, and nothing at all the second time.
 */

import { FRONT_NOTES } from "../../../../../../mcp/src/lists/grammar.js";
import { finishedDay, finishedNoteText, lifecycleFinished } from "../../../../../../mcp/src/projects/lifecycleFinish.js";
import type { ProjectLifecycleHost } from "./LifecycleStatus";

/** Where a project's front note may be, first that exists wins: a folder's front notes, or a one-note project's own note. */
export function projectNoteCandidates(project: string, kind: "folder" | "note"): string[] {
  const path = project.replace(/\/+$/, "");
  if (path.toLowerCase() === "archive" || path.toLowerCase().startsWith("archive/")) return [];
  return kind === "note" ? [path] : FRONT_NOTES.map((name: string) => `${path}/${name}`);
}

/**
 * After the project's sheet was saved as `sheet`: when no step is left open, its front note gets `status: finished` and
 * the day, saved against the version read. "finished" when it wrote, "kept" when nothing needed writing, null when the
 * sheet still has an open step. A failed read or save is left for the next save: the step's own save already landed.
 */
export async function finishProjectAfter(
  io: ProjectLifecycleHost["io"],
  project: string,
  kind: "folder" | "note",
  sheet: string,
  now: Date = new Date(),
): Promise<"finished" | "kept" | null> {
  if (!lifecycleFinished(sheet)) return null;
  for (const path of projectNoteCandidates(project, kind)) {
    const note = await io.read(path).catch(() => null);
    if (note === null) continue;
    const next = finishedNoteText(note.text, finishedDay(now));
    if (next === null) return "kept";
    try {
      await io.write(path, next, note.etag);
      return "finished";
    } catch {
      return "kept";
    }
  }
  return "kept";
}
