import { useRef } from "react";
import { slideDirection } from "../../home/phoneBack";

/**
 * Where each phone page was scrolled to, so going back lands where it was
 * left — and going forward always starts at the top.
 *
 * In memory only, per workspace and page path, for the session: the same thing Apple Notes
 * does between a folder and a note.
 */
const offsets = new Map<string, number>();
/** Home and a folder of the same name are pages of their own in each workspace. */
const keyOf = (page: string, workspace: string) => `${workspace}\n${page}`;

/** Pages remembered, at most; the oldest is forgotten first. */
const MAX_PAGES = 200;

export function rememberScroll(page: string, y: number, workspace = ""): void {
  const key = keyOf(page, workspace);
  offsets.delete(key);
  offsets.set(key, Math.max(0, y));
  if (offsets.size > MAX_PAGES) offsets.delete(offsets.keys().next().value as string);
}

/** Where a page was left, or its top. */
export function leftAt(page: string, workspace = ""): number {
  return offsets.get(keyOf(page, workspace)) ?? 0;
}

/** Where a page opens: where it was left when going back up to it, else the top. */
export function scrollFor(from: string | null, to: string, workspace = ""): number {
  if (from === null || slideDirection(from, to) !== "back") return 0;
  return leftAt(to, workspace);
}

/** Forget every remembered offset: beside every clear of this device's copy (sign-out, account or workspace change). */
export function forgetPageScrolls(): void {
  offsets.clear();
}

/**
 * `scrollFor`, decided once per page change, so a re-render never moves a page under somebody's thumb.
 * `returned` is a page coming back from a full-page slot (Mail, the map): it opens where it was left, whatever the
 * direction says, because it is the same page and its scroll may have moved since it was first shown (SUPA-527).
 */
export function usePageScroll(page: string, returned = false, workspace = ""): number {
  const last = useRef<{ page: string; workspace: string; y: number } | null>(null);
  const from = last.current?.workspace === workspace ? last.current.page : null;
  if (from !== page || returned) {
    last.current = { page, workspace, y: returned ? leftAt(page, workspace) : scrollFor(from, page, workspace) };
  }
  return last.current!.y;
}
