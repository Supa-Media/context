import { baseName, displayName, folderLabel, parentPath } from "../files/paths";

/**
 * The Trash page's words and order (Dev2, 2026-12-29, replacing design A of
 * 2026-10-17): one list, what goes soonest first, with an amber clock in its
 * last week. The server decides the date (`workspaceStore/trashList.js`); this only
 * says it.
 */

const DAY = 24 * 60 * 60 * 1000;
/** Erased within this many days: said beside an amber clock. */
export const SOON_DAYS = 7;

/** What the list answers for one thing in the trash. */
export interface TrashItem {
  trash: string;
  path: string;
  kind: "file" | "folder";
  at: number;
  eraseAt: number;
  byYou: boolean;
  byName: string | null;
  notes: number;
}

/** Whole days until `eraseAt`, never below 0: "3 days" on the morning it has 2.4 left. */
export function daysLeft(eraseAt: number, now: number): number {
  return Math.max(0, Math.ceil((eraseAt - now) / DAY));
}

export function erasedSoon(eraseAt: number, now: number): boolean {
  return eraseAt - now <= SOON_DAYS * DAY;
}

/** "Erased today", "Erased in 1 day", "Erased in 5 days" when soon; "28 days left" otherwise. */
export function eraseLabel(eraseAt: number, now: number): string {
  const days = daysLeft(eraseAt, now);
  if (!erasedSoon(eraseAt, now)) return `${days} days left`;
  if (days === 0) return "Erased today";
  return `Erased in ${days} ${days === 1 ? "day" : "days"}`;
}

/** A phone's narrower column: "3 days left", "1 day left", "Erased today". */
export function daysLeftLabel(eraseAt: number, now: number): string {
  const days = daysLeft(eraseAt, now);
  if (days === 0) return "Erased today";
  return `${days} ${days === 1 ? "day" : "days"} left`;
}

/** The name a row shows: a note's without its extension, a folder's without its sort number. */
export function trashName(item: Pick<TrashItem, "path" | "kind">): string {
  const name = baseName(item.path);
  return item.kind === "folder" ? folderLabel(name) || name : displayName(name) || name;
}

/** "from projects / hiring", or `null` for something that sat at the top of the workspace. */
export function fromLabel(path: string): string | null {
  const parent = parentPath(path);
  if (parent === "") return null;
  return `from ${parent.split("/").map((segment) => folderLabel(segment) || segment).join(" / ")}`;
}

/**
 * Who deleted it and where it was, after how long it has: "deleted by you from projects / hiring". A folder says
 * how many notes went with it first: "12 notes, deleted by Ana".
 */
export function deletedLine(item: Pick<TrashItem, "path" | "kind" | "notes" | "byYou" | "byName">): string {
  const by = item.byYou ? "deleted by you" : item.byName === null ? "deleted" : `deleted by ${item.byName}`;
  const said = [by, fromLabel(item.path)].filter(Boolean).join(" ");
  return item.kind === "folder" ? `${trashCopy.notes(item.notes)}, ${said}` : said;
}

/** "back in projects / hiring", or "back in the workspace" for something that had no folder. */
export function backLabel(path: string): string {
  return fromLabel(path)?.replace(/^from/, "back in") ?? "back in the workspace";
}

/** The same words opening a line of their own, as they do on a phone. */
export function sentence(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** Soonest erased first. */
export function soonestFirst(items: readonly TrashItem[]): TrashItem[] {
  return [...items].sort((a, b) => a.eraseAt - b.eraseAt || a.path.localeCompare(b.path));
}

export const trashCopy = {
  heading: "Trash",
  lede: (days: number) => `Deleted notes and folders stay here for ${days} days, then they are erased.`,
  empty: "Trash is empty",
  emptyDetail: (days: number) => `Deleted notes and folders stay here for ${days} days.`,
  unavailable: "The trash can't be listed right now. Try again in a moment.",
  restore: "Restore",
  restoring: "Restoring…",
  restored: "Restored",
  open: "Open",
  close: "Close the trash",
  more: "There is more in the trash than one page shows. Restore or wait for some to go, and the rest will appear.",
  notes: (count: number) => `${count} ${count === 1 ? "note" : "notes"}`,
};
