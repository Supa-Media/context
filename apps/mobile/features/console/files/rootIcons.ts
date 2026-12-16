/**
 * Every top-level folder gets an icon (Dev2, 2026-12-16: "I hate that we have root folders without an icon, it
 * should be super easy to generate them").
 *
 * A top-level folder that draws nothing (no icon somebody chose, no built-in job's icon, no default) is given one
 * the first time an editor's console lists it: the picker's own suggestion from the folder's name, in Context's own
 * icon set (`functions/folderIcons.suggest` with `set: "context"`), stored as if somebody had picked it
 * (`folderIcons.set`). Nothing is named here: no folder, no workspace, no word list; the name alone decides.
 *
 * It is stored, not drawn, so it is asked once per folder rather than on every visit, it shows the same for every
 * member, and anyone can change it from "Set icon…" afterwards like any chosen icon. A name that says nothing, or a
 * suggestion that does not answer, leaves the folder plain; it is asked again next session.
 *
 * Pure, so the hook (`fileBrowser/useRootIcons.ts`) is tested through it without a renderer.
 */
import type { Listings } from "./fileBrowser/types";

/** The most folders filled in one pass: a workspace with a hundred plain roots fills over a few visits. */
export const ROOT_ICONS_PER_PASS = 8;

/** The top-level folders the root listing holds that draw no icon at all. */
export function rootFoldersWithoutIcon(listings: Listings, iconOf: (path: string) => string | null): string[] {
  const root = listings[""];
  if (root === undefined) return [];
  return root.entries
    .filter((entry) => entry.kind === "folder" && !entry.path.includes("/") && !entry.path.startsWith("."))
    .map((entry) => entry.path)
    .filter((path) => iconOf(path) === null);
}

export interface FillRootIconsDeps {
  /** Folders that draw nothing now (`rootFoldersWithoutIcon`). */
  paths: readonly string[];
  /** Paths already asked this session; filled in here, so a refusal or a plain name is not asked again. */
  tried: Set<string>;
  suggest: (path: string) => Promise<string | null>;
  set: (path: string, icon: string) => Promise<void>;
  /** Read again before each write: somebody may have chosen one meanwhile, and that one wins. */
  iconOf: (path: string) => string | null;
}

/** Suggest and store an icon for each folder not yet tried, one at a time. Never rejects. Returns the paths given one. */
export async function fillRootIcons({ paths, tried, suggest, set, iconOf }: FillRootIconsDeps): Promise<string[]> {
  const given: string[] = [];
  for (const path of paths.filter((each) => !tried.has(each)).slice(0, ROOT_ICONS_PER_PASS)) {
    tried.add(path);
    try {
      const icon = await suggest(path);
      if (icon === null || iconOf(path) !== null) continue;
      await set(path, icon);
      given.push(path);
    } catch {
      // An icon is decoration: a refusal or an outage leaves the folder plain.
    }
  }
  return given;
}
