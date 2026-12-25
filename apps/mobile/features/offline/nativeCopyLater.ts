import type { UnsentStore } from "@context/desktop-bridge";
import { MARKER, readMarker, type Local, type Marker } from "./keptKeys";
import { loadNativeCopy } from "./nativeCopyCode";

export interface NativeCopy {
  /** Settles when a read may be answered. Never rejects. */
  ready(): Promise<void>;
  /** What could not be put back, because `localStorage` is full. */
  readonly heldBack: ReadonlyMap<string, string>;
  /** Call after every write or removal of a kept key. */
  changed(key: string): void;
  /** Keys the app still holds and `localStorage` does not, for a sign-out to check. Rejects when it cannot tell. */
  leftovers(): Promise<string[]>;
}

const NONE: ReadonlyMap<string, string> = new Map();

/** How long a read waits for the code to arrive before `localStorage` answers alone. */
const PATIENCE_MS = 3_000;

/**
 * `nativeCopy.ts`, fetched after the first load: only the desktop app needs it,
 * and every browser would pay for it.
 *
 * What is written before it arrives is in `localStorage` already, and is handed
 * over before the comparison looks at anything. Its time is written down at
 * once, so if the app is closed first, the next launch takes it for the newer of
 * the two. If the code never arrives, this session has one copy, as
 * a browser does.
 */
export function nativeCopyLater(
  storage: Local,
  app: UnsentStore,
  load: typeof loadNativeCopy = loadNativeCopy,
): NativeCopy {
  const start = readMarker(storage);
  let last = start?.at ?? 0;
  let copy: NativeCopy | null = null;
  const early = new Set<string>();
  const loaded = load().then(
    ({ nativeCopy }) => {
      copy = nativeCopy(storage, app, start);
      for (const key of early) copy.changed(key);
      early.clear();
    },
    () => {},
  );
  const patience = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, PATIENCE_MS);
    void loaded.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
  return {
    ready: async () => {
      await patience;
      await copy?.ready();
    },
    get heldBack() {
      return copy?.heldBack ?? NONE;
    },
    changed(key) {
      if (copy !== null) return copy.changed(key);
      early.add(key);
      last = Math.max(last + 1, Date.now());
      const marker: Marker = { at: last };
      try {
        storage.setItem(MARKER, JSON.stringify(marker));
      } catch {
        // Full. See `mark` in `nativeCopy.ts`.
      }
    },
    async leftovers() {
      await patience;
      if (copy !== null) return copy.leftovers();
      const rows = await app.unsentRows();
      return rows.map((row) => row.key).filter((key) => storage.getItem(key) === null);
    },
  };
}
