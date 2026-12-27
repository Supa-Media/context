/**
 * Which view somebody last picked for a folder — List or Board — kept per
 * viewer, per workspace, per folder. It is never written to a note. A "files"
 * remembered from when Notes was a view of its own reads as nothing, so the
 * folder opens in List, which is what Notes became.
 *
 * A convenience and nothing more: it lives in this browser's storage where
 * there is one, and in memory for the session where there is not (a native
 * build, a private window, blocked site data). Every access is inside a
 * `try`, because the accessor itself can throw, and a page that cannot
 * remember simply opens in its default view.
 */

import type { FolderPageView } from "./model";
import type { ProjectFilter, ProjectGroupBy } from "./projects/projectFilters";

const PREFIX = "context.folderView";
const VIEWS: readonly FolderPageView[] = ["list", "board", "chart", "lanes", "areas"];
const LOOK_PREFIX = "context.projectsLook";
const FOCUS_PREFIX = "context.projectsFocus";
const looks = new Map<string, ProjectsLook>();
const focuses = new Map<string, readonly string[]>();
const GROUPS: readonly ProjectGroupBy[] = ["priority", "status", "owner", "area"];

/** How the Projects List is grouped and filtered, remembered per viewer, per workspace, per folder. */
export interface ProjectsLook {
  readonly by: ProjectGroupBy;
  readonly filter: ProjectFilter;
}

export const DEFAULT_PROJECTS_LOOK: ProjectsLook = { by: "priority", filter: { owner: [], status: [], area: [] } };
const memory = new Map<string, FolderPageView>();

function keyOf(workspaceId: string, folder: string): string {
  return `${PREFIX}\u001f${workspaceId}\u001f${folder}`;
}

function storage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function rememberedView(workspaceId: string, folder: string): FolderPageView | null {
  const key = keyOf(workspaceId, folder);
  const held = memory.get(key);
  if (held !== undefined) return held;
  try {
    const stored = storage()?.getItem(key);
    return VIEWS.find((view) => view === stored) ?? null;
  } catch {
    return null;
  }
}

export function rememberView(workspaceId: string, folder: string, view: FolderPageView): void {
  const key = keyOf(workspaceId, folder);
  memory.set(key, view);
  try {
    storage()?.setItem(key, view);
  } catch {
    // Remembered for this session only.
  }
}

function lookKey(workspaceId: string, folder: string): string {
  return `${LOOK_PREFIX}\u001f${workspaceId}\u001f${folder}`;
}

/** A word list from storage, or nothing: anything not a list of words is dropped. */
function words(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];
}

export function rememberedProjectsLook(workspaceId: string, folder: string): ProjectsLook {
  const key = lookKey(workspaceId, folder);
  const held = looks.get(key);
  if (held !== undefined) return held;
  try {
    const stored = storage()?.getItem(key);
    if (typeof stored !== "string") return DEFAULT_PROJECTS_LOOK;
    const parsed = JSON.parse(stored) as { by?: unknown; filter?: Partial<Record<keyof ProjectFilter, unknown>> };
    const by = GROUPS.find((each) => each === parsed.by) ?? DEFAULT_PROJECTS_LOOK.by;
    return { by, filter: { owner: words(parsed.filter?.owner), status: words(parsed.filter?.status), area: words(parsed.filter?.area) } };
  } catch {
    return DEFAULT_PROJECTS_LOOK;
  }
}

export function rememberProjectsLook(workspaceId: string, folder: string, look: ProjectsLook): void {
  const key = lookKey(workspaceId, folder);
  looks.set(key, look);
  try {
    storage()?.setItem(key, JSON.stringify(look));
  } catch {
    // Remembered for this session only.
  }
}

function focusKey(workspaceId: string, folder: string): string {
  return `${FOCUS_PREFIX}\u001f${workspaceId}\u001f${folder}`;
}

/** The lead or area the Projects page was last left on (`FocusPlace.id`s, outermost first); none for the page of all of them. */
export function rememberedFocus(workspaceId: string, folder: string): readonly string[] {
  const key = focusKey(workspaceId, folder);
  const held = focuses.get(key);
  if (held !== undefined) return held;
  try {
    return words(JSON.parse(storage()?.getItem(key) ?? "[]"));
  } catch {
    return [];
  }
}

export function rememberFocus(workspaceId: string, folder: string, at: readonly string[]): void {
  const key = focusKey(workspaceId, folder);
  focuses.set(key, at);
  try {
    storage()?.setItem(key, JSON.stringify(at));
  } catch {
    // Remembered for this session only.
  }
}

/** For tests: forget everything held in memory. */
export function forgetViews(): void {
  focuses.clear();
  memory.clear();
  looks.clear();
}
