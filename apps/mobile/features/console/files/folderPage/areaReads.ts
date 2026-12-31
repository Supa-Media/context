/** What the console takes from the Areas app besides which folders are areas (`areaChoicesHere.ts`, `areaPreloadHere.ts`). */

import type { FolderReadOptions } from "../folderReadQueue";
import type { FolderListSource } from "../listBlock/model";
import type { FolderPageHost } from "./useFolderPage";

/** The areas a project can serve. */
export interface AreaChoices {
  readonly choices: readonly string[];
  readonly named: (folder: string) => string;
  /** What an area calls itself, by its path from the Areas folder: its note's heading, else its folder in words. Null for a folder that is no area. */
  readonly titled: (path: string) => string | null;
}

/** For a project's page and the Projects List; undefined until read, or while not `enabled`. */
export type UseAreaChoices = (host: FolderPageHost | undefined, root: string, enabled: boolean) => AreaChoices | undefined;

/** Reads the Areas folder ahead, so opening it draws at once. */
export type PreloadAreas = (source: FolderListSource | undefined, root: string, options?: FolderReadOptions) => void;
