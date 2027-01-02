import type { ListNote } from "../console/files/listBlock/model";
import { isServerRefusal } from "../console/files/browser/errors";
import { ReadCancelled, type FolderReadOptions } from "../console/files/readCancelled";

interface Inputs {
  /** The front notes on this device, or null where it can't say. */
  held: (folders: readonly string[]) => Promise<readonly ListNote[] | null>;
  ask: (folders: readonly string[], options?: FolderReadOptions) => Promise<readonly ListNote[]>;
  /** The server said something else than what was drawn. */
  changed: () => void;
  refreshMs: number;
}

/** What a page draws of them: a version alone redraws nothing. */
const drawn = (notes: readonly ListNote[], texts: ReadonlySet<string>) =>
  JSON.stringify([...notes].sort((a, b) => (a.path < b.path ? -1 : 1)).map((note) => [note.path, note.properties, note.heading ?? "", note.lede ?? "", texts.has(note.path) ? note.text : null]));
const withText = (notes: readonly ListNote[]) => notes.filter((note) => note.text !== undefined).map((note) => note.path);

/**
 * A folder's front notes from this device, and the server's behind them. Every folder page waits for the front notes of
 * the folders above it, so asking the server first made each page on a phone wait for the network (2027-01-02).
 *
 * The server's answer stands in for the device's until the device's own changes: a note saved here, or a sync.
 */
export function frontsFirst({ held, ask, changed, refreshMs }: Inputs) {
  const answered = new Map<string, { front: readonly ListNote[]; at: number; device: string }>();
  /** The newest request for each, and the device's answer it stands behind. */
  const asking = new Map<string, { device: string }>();
  return {
    stale: () => {
      for (const each of answered.values()) each.at = 0;
      asking.clear();
    },
    load: async (folders: readonly string[], options?: FolderReadOptions): Promise<readonly ListNote[]> => {
      const key = JSON.stringify(folders);
      // The server is asked after this is read, so its answer is never older than what it stands in for.
      const here = await held(folders).catch(() => null);
      if (options?.signal?.aborted === true) throw new ReadCancelled();
      if (here === null) return ask(folders, options);
      const before = answered.get(key);
      const device = JSON.stringify(here);
      const stands = before !== undefined && before.device === device;
      const shown = stands ? before.front : here;
      if (options?.ahead !== true && (!stands || Date.now() - before.at >= refreshMs) && asking.get(key)?.device !== device) {
        const mine = { device };
        asking.set(key, mine);
        // Without this caller's signal: later readers stand on the same request.
        void ask(folders, options?.epoch === undefined ? undefined : { epoch: options.epoch }).then(
          (front) => {
            if (asking.get(key) !== mine) return;
            asking.delete(key);
            answered.set(key, { front, at: Date.now(), device });
            const both = new Set(withText(front).filter((path) => withText(shown).includes(path)));
            if (drawn(front, both) !== drawn(shown, both)) changed();
          },
          (error: unknown) => {
            // Not reached is asked again by the next read. Refused takes back what the server said before.
            if (asking.get(key) !== mine) return;
            asking.delete(key);
            if (isServerRefusal(error)) answered.delete(key);
          },
        );
      }
      return shown;
    },
  };
}
