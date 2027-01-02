/**
 * A comment thread asked for from outside the note: Agent Mail's "Open in note" opens the note with that thread
 * active (projects/doc-collaboration, part 1). The editor takes it once the note it names is the one it holds and the
 * thread is in its text (`LiveEditor.web.tsx`); the iPhone's takes it at once and waits for the text itself. One at a time; a newer ask replaces an older one.
 */

import { useSyncExternalStore } from "react";

let wanted: { path: string; thread: string } | null = null;

const THREAD_ID = /^[a-z0-9]{4,12}$/;

/** A `?comment=` value, as a link to a thread carries it (`/console/@<slug>?note=<path>&comment=<thread>`), or null. */
export function commentFromQuery(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && THREAD_ID.test(raw) ? raw : null;
}

export function wantThreadIn(path: string, thread: string): void {
  wanted = { path, thread };
  asks += 1;
  for (const each of [...listeners]) each();
}

let asks = 0;
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** How many threads have been asked for, for what would move a page a moment from now and must not if one was since. */
export const threadAsksNow = (): number => asks;

/** Changes with every ask, so a page already open on one comment looks again when another on it is pressed. */
export const useThreadAsks = (): number => useSyncExternalStore(listen, () => asks, () => asks);

/** Whether a thread is waiting to be shown in the note at `path`: it says where the page opens, not where it was left. */
export const threadWantedIn = (path: string | null | undefined): boolean => wanted !== null && path != null && wanted.path === path;

/** The thread wanted in the note at `path`, once, when `has(thread)` says the note holds it; else null. */
export function takeWantedThread(path: string | null | undefined, has: (thread: string) => boolean): string | null {
  if (wanted === null || path == null || wanted.path !== path || !has(wanted.thread)) return null;
  const thread = wanted.thread;
  wanted = null;
  return thread;
}
