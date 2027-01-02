import { useRef } from "react";
import { slideDirection } from "../../home/phoneBack";

/**
 * Where each phone page was scrolled to, so going back lands where it was
 * left — and going forward always starts at the top.
 *
 * In memory only, per page path, for the session: the same thing Apple Notes
 * does between a folder and a note.
 */
const offsets = new Map<string, number>();

/** Pages remembered, at most; the oldest is forgotten first. */
const MAX_PAGES = 200;

export function rememberScroll(page: string, y: number): void {
  offsets.delete(page);
  offsets.set(page, Math.max(0, y));
  if (offsets.size > MAX_PAGES) offsets.delete(offsets.keys().next().value as string);
}

/** Where a page was left, or its top. */
export function leftAt(page: string): number {
  return offsets.get(page) ?? 0;
}

/** Where a page opens: where it was left when going back up to it, else the top. */
export function scrollFor(from: string | null, to: string): number {
  if (from === null || slideDirection(from, to) !== "back") return 0;
  return leftAt(to);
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
export function usePageScroll(page: string, returned = false): number {
  const last = useRef<{ page: string; y: number } | null>(null);
  if (last.current === null || last.current.page !== page || returned) {
    last.current = { page, y: returned ? leftAt(page) : scrollFor(last.current?.page ?? null, page) };
  }
  return last.current.y;
}
