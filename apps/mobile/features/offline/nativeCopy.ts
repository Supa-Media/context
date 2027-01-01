import type { UnsentRow, UnsentStore } from "@context/desktop-bridge";
import { parseFiled } from "./filed";

/**
 * A second copy of unsent typing, kept by the desktop app in a file.
 *
 * `localStorage` stays the store: every read and write is answered from it, at
 * once, as in a browser. But WebKit, which the Rust app draws with, writes it to
 * disk a moment after the write returns, and may clear it. Losing a cached note
 * that way costs a download. Losing the queue costs somebody's words.
 *
 * So each write to a key that is the only copy of something is also sent to the
 * app, and the first thing a launch does is compare the two:
 *
 * - `localStorage` lost its last writes, or all of them: they are put back.
 * - The app missed some, because it was closed first: it is told again.
 *
 * What tells the two apart is a time, written to `localStorage` under `MARKER`
 * beside every write, and kept by the app with every row.
 *
 * When that cannot be told, the words are kept: putting back an edit that was
 * already sent ends in a merge, and dropping one ends in lost work.
 */

/** Not under `keys.ts`'s namespace, and holds a time and nothing else, so a sign-out can leave it. */
export const MARKER = "context.lc.native-copy.v1";

/** How long a read waits for the app before it is answered from `localStorage` as it is. */
const PATIENCE_MS = 3_000;

/** How long a removal is remembered: well past the time WebKit takes to write one down. */
const REMEMBER_MS = 5_000;

const OTHER_KEPT = ["context.lc.meetings\u001f", "context.feedback.queue.v1"];

/** Whether a key can hold the only copy of what somebody wrote. */
export function isKept(key: string): boolean {
  if (parseFiled(key) !== null) return true;
  return OTHER_KEPT.some((prefix) => key.startsWith(prefix));
}

interface Marker {
  at: number;
  /**
   * Everything the app held was in `localStorage` when this was written. So a
   * row older than this that `localStorage` lacks was removed. Without it, the
   * row may be words that were never put back.
   */
  settled?: true;
}

export interface NativeCopy {
  /** Settles when a read may be answered. Never rejects. */
  ready(): Promise<void>;
  /** Whether what the app holds has been compared with `localStorage`. False for good when the app could not be asked. */
  readonly settled: boolean;
  /** What could not be put back, because `localStorage` is full. */
  readonly heldBack: ReadonlyMap<string, string>;
  /** Call after every write or removal of a kept key. */
  changed(key: string): void;
  /** Keys the app still holds and `localStorage` does not, for a sign-out to check. Rejects when it cannot tell. */
  leftovers(): Promise<string[]>;
}

type Local = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function readMarker(storage: Local): Marker | null {
  try {
    const value = JSON.parse(storage.getItem(MARKER) ?? "null") as Marker | null;
    return typeof value?.at === "number" ? value : null;
  } catch {
    return null;
  }
}

export function nativeCopy(storage: Local, app: UnsentStore, now: () => number = Date.now): NativeCopy {
  const start = readMarker(storage);
  let last = start?.at ?? 0;
  let working = true;
  /** See `Marker`. */
  let settled = false;
  /** Changed here since the page loaded, so what the app held for it before is out of date. */
  const touched = new Set<string>();
  /** To be sent to the app. The value is read when it is sent, so ten keystrokes in a row are one write. */
  const unsent = new Set<string>();
  const removed = new Map<string, number>();
  const heldBack = new Map<string, string>();

  const tick = () => (last = Math.max(last + 1, now()));
  const mark = () => {
    const marker: Marker = settled && heldBack.size === 0 ? { at: last, settled } : { at: last };
    try {
      storage.setItem(MARKER, JSON.stringify(marker));
    } catch {
      // Full. The marker is then old, so the app's rows count as newer, which they are.
    }
  };

  async function compare(): Promise<void> {
    const rows = await app.unsentRows();
    const known = new Set<string>();
    for (const row of rows) {
      known.add(row.key);
      if (!touched.has(row.key)) await settle(row);
    }
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && isKept(key) && !known.has(key)) unsent.add(key);
    }
    settled = true;
    mark();
  }

  async function settle({ key, value, at }: UnsentRow): Promise<void> {
    const here = storage.getItem(key);
    const newer = start === null || at > start.at;
    if (value === null) {
      if (here !== null && !newer) unsent.add(key);
      else {
        storage.removeItem(key);
        await app.forgetUnsent(key);
      }
    } else if (here === null && start?.settled && !newer) {
      await app.forgetUnsent(key);
    } else if (here === null || (here !== value && newer)) {
      // Out of the way first: an old value left here would look like the newer one at the next launch.
      storage.removeItem(key);
      try {
        storage.setItem(key, value);
      } catch {
        heldBack.set(key, value);
      }
    } else if (here !== value) {
      unsent.add(key);
    }
  }

  let sending: Promise<void> = compare().catch(() => {
    working = false;
  });
  const patience = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, PATIENCE_MS);
    void sending.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });

  function send(): Promise<void> {
    sending = sending.then(async () => {
      for (const key of unsent) {
        if (!working) return;
        unsent.delete(key);
        const value = storage.getItem(key);
        const at = tick();
        try {
          await app.setUnsent(key, value, at);
        } catch {
          // For the rest of the session. The next launch compares the two again.
          working = false;
          return;
        }
        if (value === null) {
          removed.set(key, at);
          setTimeout(() => void forget(key, at), REMEMBER_MS);
        } else {
          removed.delete(key);
        }
      }
    });
    return sending;
  }

  /** Drops a remembered removal, unless the key has been written again. */
  function forget(key: string, at: number): Promise<void> {
    sending = sending.then(async () => {
      if (!working || removed.get(key) !== at || unsent.has(key)) return;
      removed.delete(key);
      await app.forgetUnsent(key).catch(() => {});
    });
    return sending;
  }

  void send();
  return {
    ready: () => patience,
    get settled() {
      return settled;
    },
    heldBack,
    changed(key) {
      touched.add(key);
      heldBack.delete(key);
      tick();
      mark();
      if (!working) return;
      unsent.add(key);
      void send();
    },
    async leftovers() {
      await send();
      for (const [key, at] of [...removed]) await forget(key, at);
      const rows = await app.unsentRows();
      return rows.map((row) => row.key).filter((key) => storage.getItem(key) === null);
    },
  };
}
