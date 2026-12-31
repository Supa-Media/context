/**
 * The areas a project can serve, for its page's "area" value: every area in
 * the Areas folder, sub-areas included, each read by its name
 * ("Engineering / CI CD"), from the Areas page's own read through the same
 * page cache. Read only on a project's page (`enabled`), so no other folder
 * page pays for it. See `areaProjects.ts`.
 */

import { useMemo } from "react";
import type { ListNote } from "../../listBlock/model";
import { ABOUT_NOTE, baseName, parentPath } from "../../paths";
import { useFolderNotes, type FolderPageHost } from "../useFolderPage";
import { areaKey } from "./areaProjects";
import { areaTitle } from "../noteLines";
import type { AreaNode } from "../areaSeat";
import { areaTree, isArea } from "./seat";

export interface AreaChoices {
  readonly choices: readonly string[];
  readonly named: (folder: string) => string;
  /** What an area calls itself, by its path from the Areas folder: its note's heading, else its folder in words. Null for a folder that is no area. */
  readonly titled: (path: string) => string | null;
}

/** `AreaChoices.titled`, over the Areas folder's notes. A path is matched in any case, as an `area:` line is. */
export function areaTitles(root: string, notes: readonly ListNote[]): (path: string) => string | null {
  const headings = new Map(notes.filter((note) => note.path.endsWith(`/${ABOUT_NOTE}`)).map((note) => [parentPath(note.path), note.heading?.trim() ?? ""]));
  const folders = new Map<string, string>();
  for (const { path } of notes) for (let folder = parentPath(path); folder.length > root.length; folder = parentPath(folder)) folders.set(areaKey(folder), folder);
  // Areas this reader cannot see, or that are not here yet: the line's own words are all there is to go by.
  if (folders.size === 0) return (path) => areaTitle(baseName(path));
  return (path) => {
    const folder = folders.get(areaKey(`${root}/${path}`));
    if (folder === undefined || !isArea(folder, root, notes)) return null;
    return headings.get(folder) || areaTitle(baseName(folder));
  };
}

function flatten(node: AreaNode, trail: string, into: Map<string, string>): void {
  for (const sub of node.areas) {
    const name = trail === "" ? areaTitle(sub.seat.name) : `${trail} / ${areaTitle(sub.seat.name)}`;
    into.set(sub.seat.folder, name);
    flatten(sub, name, into);
  }
}

/** An area line's name: the area's, or, for a line naming no area here, its last folder's. */
export function areaName(folder: string, names: ReadonlyMap<string, string>): string {
  const key = areaKey(folder);
  for (const [path, name] of names) if (areaKey(path) === key) return name;
  const said = folder.replace(/\/+$/, "");
  return areaTitle(said.slice(said.lastIndexOf("/") + 1));
}

export function useAreaChoices(host: FolderPageHost | undefined, root: string, enabled: boolean): AreaChoices | undefined {
  const read = useFolderNotes(enabled && root !== "" ? host : undefined, root);
  return useMemo(() => {
    if (!enabled || read.notes === null) return undefined;
    const names = new Map<string, string>();
    flatten(areaTree(root, root, read.notes), "", names);
    return { choices: [...names.keys()], named: (folder: string) => areaName(folder, names), titled: areaTitles(root, read.notes) };
  }, [enabled, read.notes, root]);
}
