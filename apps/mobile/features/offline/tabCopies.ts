import { liveRecordWaits } from "./filed";
import { copiesIn, parsedOf, placeOf, typedIn } from "./makeRoom";

/** What one tab holds at most. The one used longest ago goes first, and is read from the server again. */
const MOST = 300;
const MOST_CHARACTERS = 20_000_000;

type Local = Pick<Storage, "getItem" | "removeItem" | "key" | "length">;

/**
 * Copies of notes in a browser: in this tab's memory, never written down.
 *
 * Offline reading belongs to the desktop and phone apps (Seyi, 2026-10-08), yet every note opened left its text and its
 * live-sync record in the browser for good, until the browser was full and a meeting could not be written down
 * (2026-12-31). A record is on disk only while it holds words the server doesn't have, or while a draft or a queued
 * edit of its note waits: what is sent of those depends on the record. Everything else is held here, where every reader
 * of the store still finds it, so that opening a note again in the same tab is as quick as it was.
 *
 * The text of an opened note is the one exception: with `app.browser-copy` on it is shown while the server is asked
 * (Seyi, 2026-12-22), so it is written down for those who have that, at most `MAX_ENTRIES` of them (`sweep`).
 */
export interface TabCopies {
  get(key: string): string | null;
  keys(): string[];
  /** This tab wrote `raw` to the disk: when its words are sent, it may go. Only read here, it may be another tab's. */
  wrote(key: string, raw: string): void;
  /** Holds `value` if it is only a copy, taking it off the disk. False when it has to be written down. */
  hold(key: string, value: string): boolean;
  /** The records that a draft or queued edit about to be written needs beside it. */
  neededBy(key: string, value: string): [key: string, raw: string][];
  drop(key: string): void;
  /** Takes the live-sync records that earlier versions left on the disk. Copies of a note's text there age out (`sweep`). */
  gather(): void;
  /** Whether the text of notes is written down. Answers the ones held here that now have to be. */
  writeText(on: boolean): [key: string, raw: string][];
  clear(): void;
}

const isRecord = (key: string) => parsedOf(key)?.kind === "collaboration";

/** One that can't be read holds no words anybody can send, and would stand before this one for good. */
function readable(raw: string): boolean {
  try {
    return typeof JSON.parse(raw) === "object";
  } catch {
    return false;
  }
}

export function tabCopies(storage: Local): TabCopies {
  const held = new Map<string, string>();
  /** Live-sync records on the disk as this tab wrote them. Any other may hold words typed in another tab. */
  const written = new Map<string, string>();
  let characters = 0;
  let textWritten = false;

  const drop = (key: string) => {
    characters -= held.get(key)?.length ?? 0;
    held.delete(key);
  };
  const keep = (key: string, value: string) => {
    drop(key);
    held.set(key, value);
    characters += value.length;
    for (const oldest of held.keys()) {
      if (held.size <= MOST && characters <= MOST_CHARACTERS) break;
      drop(oldest);
    }
  };
  function* waiting(): Iterable<[string, string]> {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      const kind = key === null ? undefined : parsedOf(key)?.kind;
      if (kind !== "draft" && kind !== "outbox") continue;
      const raw = storage.getItem(key!);
      if (raw !== null) yield [key!, raw];
    }
  }

  return {
    get(key) {
      const value = held.get(key);
      if (value === undefined) return null;
      // Used now, so the last to go.
      held.delete(key);
      held.set(key, value);
      return value;
    },
    keys: () => [...held.keys()],
    wrote(key, raw) {
      if (isRecord(key)) written.set(key, raw);
    },
    hold(key, value) {
      const parsed = parsedOf(key);
      if (parsed === null || (parsed.kind !== "note" && parsed.kind !== "collaboration")) return false;
      const needed = parsed.kind === "note" ? textWritten : liveRecordWaits(value);
      if (needed || typedIn(waiting()).has(placeOf(parsed.workspaceId, parsed.path))) {
        drop(key);
        return false;
      }
      keep(key, value);
      const there = storage.getItem(key);
      if (there !== null && (parsed.kind === "note" || there === written.get(key) || !readable(there) || !liveRecordWaits(there))) storage.removeItem(key);
      written.delete(key);
      return true;
    },
    neededBy(key, value) {
      const { kind } = parsedOf(key) ?? {};
      if (held.size === 0 || (kind !== "draft" && kind !== "outbox")) return [];
      const typed = typedIn([[key, value]]);
      return [...held].filter(([each]) => {
        const { workspaceId, path } = parsedOf(each)!;
        // One on the disk already is another tab's, and may hold words typed there.
        return typed.has(placeOf(workspaceId, path)) && storage.getItem(each) === null;
      });
    },
    drop(key) {
      drop(key);
      written.delete(key);
    },
    gather() {
      for (const [key, raw] of copiesIn(storage, isRecord, [])) {
        storage.removeItem(key);
        if (!held.has(key)) keep(key, raw);
      }
    },
    writeText(on) {
      textWritten = on;
      return on ? [...held].filter(([key]) => !isRecord(key)) : [];
    },
    clear() {
      held.clear();
      characters = 0;
    },
  };
}
