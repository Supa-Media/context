/**
 * A note's read, asked for the moment somebody shows they are about to open
 * it — a pointer over its row, a finger down on it — rather than when the
 * press lands.
 *
 * Owner, 2026-10-11: "speed is essential, especially for a notetaking app."
 * Since a plain browser stopped keeping a copy of the workspace (online means
 * server, 2026-10-08), every open is a whole read away, and a read is a control
 * plane call that reaches the bucket. The pointer is usually over a row for a
 * few hundred milliseconds before it is pressed, so starting the read there
 * takes that much off what the person waits for, and on a quick read all of it.
 *
 * **This is the read, early, not a cache.** What `take` hands back is the
 * server's answer to a request made a moment ago, never a copy kept from an
 * earlier visit, which is why three rules hold:
 *
 *  - **It is used once.** `take` removes it, so reopening a note later always
 *    asks again.
 *  - **It is young or it is nothing.** Past `PREFETCH_FRESH_MS` from when it
 *    was asked, it is dropped and the open reads afresh.
 *  - **A failure is never kept.** A read that fails is forgotten, so an open
 *    asks again rather than repeating an error from before the press.
 *
 * A note listed on screen is the other sign (Dev, 2026-12-21: "let's load the
 * listed notes lazily when we are on the screen"): a phone has no pointer, and
 * a finger rests on a row for about a tenth of a second. The first few notes a
 * list shows are read together, in one batch, once the page is idle, and kept
 * for `PREFETCH_SHOWN_FRESH_MS`, longer than a hover's read because a person
 * reads a list before pressing. The same three rules hold for them.
 *
 * Whoever calls `prefetch` decides whether a read is worth asking for; the
 * note the editor already holds is never one (`useOpenNote`), because its
 * answer would predate the typing on screen.
 */

/** A list's read has nothing an open can use: the open asks for itself, at once (`retryRead.ts`). */
export class NotReadAhead extends Error {}

/** How long an early read stays usable, from when it was asked. */
export const PREFETCH_FRESH_MS = 8_000;

/** How long a read asked for a note listed on screen stays usable. */
export const PREFETCH_SHOWN_FRESH_MS = 30_000;

/** How many of the notes a list shows are read ahead: about a phone screen's worth. */
export const PREFETCH_SHOWN_LIMIT = 8;

/** At most this many early reads at once; hovering down a long list asks for the last few. */
export const PREFETCH_LIMIT = 12;

interface Entry<T> {
  at: number;
  fresh: number;
  read: Promise<T>;
}

export interface NotePrefetch<T> {
  /** Ask for `key`'s read now, unless one young enough is already on its way; it stays usable `freshMs`. */
  prefetch(key: string, start: () => Promise<T>, freshMs?: number): void;
  /** Whether `key` has no young read on its way, so asking for one would start a read. */
  wants(key: string): boolean;
  /** The early read for `key`, removed; `undefined` when there is none young enough. */
  take(key: string): Promise<T> | undefined;
  /** Forget everything, for a context switch or a sign-out. */
  clear(): void;
}

export function createNotePrefetch<T>(now: () => number = Date.now): NotePrefetch<T> {
  const entries = new Map<string, Entry<T>>();

  const young = (entry: Entry<T>) => now() - entry.at < entry.fresh;

  return {
    wants(key) {
      const held = entries.get(key);
      return held === undefined || !young(held);
    },
    prefetch(key, start, freshMs = PREFETCH_FRESH_MS) {
      const held = entries.get(key);
      if (held !== undefined && young(held)) return;
      for (const [other, entry] of entries) if (!young(entry)) entries.delete(other);
      // Oldest first: a Map iterates in insertion order.
      while (entries.size >= PREFETCH_LIMIT) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      let read: Promise<T>;
      try {
        read = start();
      } catch {
        return;
      }
      const entry = { at: now(), fresh: freshMs, read };
      entries.set(key, entry);
      read.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
    },
    take(key) {
      const entry = entries.get(key);
      if (entry === undefined) return undefined;
      entries.delete(key);
      return young(entry) ? entry.read : undefined;
    },
    clear() {
      entries.clear();
    },
  };
}

/**
 * One batch read, handed out as a read per path: what `prefetch` keeps for each
 * note a list shows. A path the batch did not answer, or a batch that failed,
 * is a failed read for that path, which `prefetch` forgets.
 */
export function splitBatch<T>(
  paths: readonly string[],
  readAll: (paths: readonly string[]) => Promise<ReadonlyMap<string, T>>,
): Map<string, Promise<T>> {
  const batch = readAll(paths);
  const reads = new Map<string, Promise<T>>();
  for (const path of paths) {
    const read = batch.then((answered) => {
      const note = answered.get(path);
      if (note === undefined) throw new NotReadAhead("Not read ahead");
      return note;
    });
    // Nobody may ever take this read: its failure is handled here, not left unhandled.
    read.catch(() => undefined);
    reads.set(path, read);
  }
  return reads;
}
