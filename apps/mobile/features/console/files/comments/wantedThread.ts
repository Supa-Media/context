/**
 * A comment thread asked for from outside the note: Agent Mail's "Open in note" opens the note with that thread
 * active (projects/doc-collaboration, part 1). The editor takes it once the note it names is the one it holds and the
 * thread is in its text (`LiveEditor.web.tsx`). One at a time; a newer ask replaces an older one.
 */

let wanted: { path: string; thread: string } | null = null;

const THREAD_ID = /^[a-z0-9]{4,12}$/;

/** A `?comment=` value, as a comment email links a thread (`/console/@<slug>?note=<path>&comment=<thread>`), or null. */
export function commentFromQuery(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && THREAD_ID.test(raw) ? raw : null;
}

export function wantThreadIn(path: string, thread: string): void {
  wanted = { path, thread };
}

/** The thread wanted in the note at `path`, once, when `has(thread)` says the note holds it; else null. */
export function takeWantedThread(path: string | null | undefined, has: (thread: string) => boolean): string | null {
  if (wanted === null || path == null || wanted.path !== path || !has(wanted.thread)) return null;
  const thread = wanted.thread;
  wanted = null;
  return thread;
}
