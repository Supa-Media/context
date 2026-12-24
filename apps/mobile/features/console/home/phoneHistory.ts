import { useEffect, useState } from "react";

/**
 * THE PAGES A PHONE HAS SHOWN, SO ‹ CAN GO BACK TO THE LAST ONE.
 *
 * Dev2 (2026-10-18): *"when I click the back button it should take me to the
 * previous page, regardless of how nested the note i clicked was"*. Notes now
 * lists hand-written notes from every folder, so a note three folders deep is
 * one press from the first page, and ‹ going *up* from it (to its folder,
 * then the folder above) was a walk through pages the person never opened.
 * ‹ goes back to the page before this one; only a page with nothing before it
 * (the app opened straight onto a note by its link) falls back to going up a
 * level (`phoneBackLevels`).
 *
 * The keys are the page keys `PageSlide` already slides between: a path, `""`
 * for Notes and `FOLDERS_PAGE` for Folders. A module value like `homeView.ts`,
 * because the page that records a visit (`BrowsePane`) and the button that
 * reads it (`consoleAccountSlot`) are far apart.
 */

const MAX_PAGES = 50;

let pages: string[] = [];
let scope: string | null = null;
/** The next visit takes the current page's place rather than going on top (`leavePage`). */
let replacing = false;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

/**
 * The page now showing is `key`. Arriving at the page before the current one
 * is going back, so the current one is dropped; anything else is a new page on
 * top. A new workspace starts a new history: the old one's paths mean nothing
 * here.
 */
export function visitPage(key: string, workspace: string | null): void {
  if (workspace !== scope) {
    scope = workspace;
    pages = [];
  }
  const count = pages.length;
  if (pages[count - 1] === key) return;
  if (replacing) {
    replacing = false;
    pages = [...pages.slice(0, -1), key];
  } else if (pages[count - 2] === key) pages = pages.slice(0, -1);
  else pages = [...pages, key].slice(-MAX_PAGES);
  notify();
}

/** The page before the one showing, or `null` when there is none. */
export function previousPage(): string | null {
  return pages.length >= 2 ? pages[pages.length - 2]! : null;
}

/**
 * ‹ is about to go somewhere other than the page before: up a level from a
 * page with nothing before it, or straight to Notes. Up from the first page
 * takes its place, or the next ‹ would come back down to it; Notes starts the
 * history again, as the page everything else is opened from.
 */
export function leavePage(toNotes: boolean): void {
  if (toNotes) pages = [];
  else replacing = pages.length > 0;
}

/**
 * A note or folder moved: every page at its old path is now at its new one.
 * The history outlives each page, so a path left behind put the old name on ‹,
 * and pressing it asked for a page that no longer exists and stayed where it
 * was. `workspace` is whose file moved, where the caller knows: a move that
 * lands after switching must not rename a page of the workspace switched to.
 */
export function movePage(from: string, to: string, workspace?: string | null): void {
  if (workspace !== undefined && workspace !== scope) return;
  const within = `${from}/`;
  const next: string[] = [];
  for (const page of pages) {
    const at = page === from ? to : page.startsWith(within) ? to + page.slice(from.length) : page;
    // The new path may already have been shown on top of the old one: one page, not two.
    if (next[next.length - 1] !== at) next.push(at);
  }
  if (next.length === pages.length && next.every((page, index) => page === pages[index])) return;
  pages = next;
  notify();
}

/** Forget every page: a new console, or a test. */
export function resetPhoneHistory(): void {
  pages = [];
  scope = null;
  replacing = false;
  notify();
}

/**
 * Record `key` whenever it changes; `null` records nothing (a pointer layout,
 * the map).
 *
 * Mounting and unmounting say nothing about the history. Every address is a
 * route of its own, so opening a note from Notes mounts a new page: a history
 * that started over with each one never held two pages, and ‹ always went up a
 * level, to a "Folders" nobody had opened (SUPA-343, fix 2). The console around
 * the pages is what stays, and it ends the history (`usePhoneHistoryEnd`).
 */
export function usePhoneHistory(key: string | null, workspace: string | null): void {
  useEffect(() => {
    if (key !== null) visitPage(key, workspace);
  }, [key, workspace]);
}

/**
 * Forget the pages when the console goes: signing out, or leaving for another
 * part of the app. One console never inherits another's history, which would
 * put the name of the last person's note on ‹. On leaving only, because a
 * page's first visit is recorded before the console's own effects run.
 */
export function usePhoneHistoryEnd(): void {
  useEffect(() => resetPhoneHistory, []);
}

/** `previousPage()`, re-read whenever the history moves. */
export function usePreviousPage(): string | null {
  const [previous, setPrevious] = useState(previousPage);
  useEffect(() => {
    const listener = () => setPrevious(previousPage());
    listener();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return previous;
}
