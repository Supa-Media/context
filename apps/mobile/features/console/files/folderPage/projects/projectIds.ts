/**
 * The id is what makes a project (Dev, 2026-12-07, part 4 of SUPA-182): a note whose front matter holds an `id:`
 * like `SUPA-12` is a project wherever it sits, and a folder is one when its front note holds it. The Projects List
 * reads only that (`docs/decisions/app-and-console/project-ids.md`; the gateway's own reader is
 * `apps/mcp/src/projects/projectPaths.js`).
 *
 * - **On the List**: a row of the Projects folder is drawn when it holds an id, or asks for one (an `id:` line left
 *   blank, which the save fills: a project just added here, before the device hears its number). A note or folder
 *   there with neither waits, off the List, until it gets one.
 * - **From anywhere else**: each id'd note the reader may see outside the Projects folder is a row too
 *   (`FolderListSource.loadProjects`, the gateway's `/files/projects`), its folder when it is a front note.
 * - **Archived** projects stay off the active List: moving one to the archive is what takes it off.
 *
 * **Its lifecycle.** The gateway's answer covers every project, those of the Projects folder too, and names each one's
 * lifecycle where its index can tell it (SUPA-310). Every row carries it (`FolderItem.lifecycle`), so a row whose sheet
 * the page does not hold yet draws from it instead of reading the sheet (`useNearestLifecycle`).
 *
 * Pure.
 */

import { FRONT_NOTES } from "../../../../../../mcp/src/lists/grammar.js";
import { isProjectId as isListedProjectId } from "../../../../../../mcp/src/lists/projectId.js";
import type { ListNote, PropertyValue } from "../../listBlock/model";
import { baseName, parentPath } from "../../paths";
import { folderItems, type FolderItem, type ItemEntry } from "../model";

/** Whether a front-matter value is a project id, `SUPA-12` (the gateway's own reader). A bare number is none. */
export function isProjectId(value: PropertyValue | undefined): boolean {
  return isListedProjectId(value);
}

/** Whether a note's properties hold an `id:` line left blank: it asks the save for one. */
export function asksForProjectId(properties: Readonly<Record<string, PropertyValue>>): boolean {
  if (!Object.hasOwn(properties, "id")) return false;
  const value = properties.id;
  return value === null || (Array.isArray(value) && value.length === 0) || (typeof value === "string" && value.trim() === "");
}

/** Whether an item is a project on the List: it holds an id, or has asked for one. */
export function isProjectItem(item: Pick<FolderItem, "properties">): boolean {
  return isProjectId(item.properties.id) || asksForProjectId(item.properties);
}

/** Whether a path is in the Archive (the folder doing its job, `archive` by default): archived projects are off the List. */
function archived(path: string, archive: string): boolean {
  return archive !== "" && (path === archive || path.startsWith(`${archive}/`));
}

/**
 * The rows of a Projects List: the folder's own items that are projects (and its Backlog folder, drawn as the band),
 * then the projects kept anywhere else, each as the row its own folder would draw (a front note's folder, else the
 * note). `outside` is what the gateway named; any under `folder` are already its own items.
 */
export function projectListItems(
  folder: string,
  items: readonly FolderItem[],
  backlog: string | null,
  outside: readonly ListNote[],
  archive: string,
): FolderItem[] {
  const own = items.filter((item) => item.path === backlog || isProjectItem(item));
  const inside = folder === "" ? "" : `${folder}/`;
  const seen = new Set(own.map((item) => item.path));
  const entries: ItemEntry[] = [];
  for (const note of outside) {
    if (note.path.startsWith(inside) || archived(note.path, archive)) continue;
    const front = FRONT_NOTES.includes(baseName(note.path));
    const path = front ? parentPath(note.path) : note.path;
    if (path === "" || seen.has(path)) continue;
    seen.add(path);
    entries.push({ kind: front ? "folder" : "file", path, name: baseName(path) });
  }
  // Drawn as the gateway read them: the front note alone speaks for its folder.
  const elsewhere = entries.length === 0 ? [] : folderItems("", entries, outside).items.filter(isProjectItem);
  const lifecycles = new Map(
    outside.flatMap((note) =>
      note.lifecycle === undefined ? [] : [[FRONT_NOTES.includes(baseName(note.path)) ? parentPath(note.path) : note.path, note.lifecycle] as const],
    ),
  );
  return [...own, ...elsewhere].map((item) => {
    const lifecycle = lifecycles.get(item.path);
    return lifecycle === undefined ? item : { ...item, lifecycle };
  });
}
