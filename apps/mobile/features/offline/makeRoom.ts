import { liveRecordWaits, parseFiled } from "./filed";
import { parseKey, type ParsedKey } from "./keys";
import { parseOutbox } from "./outbox";

/** Freed at once, so that a browser that is full doesn't look for room again on every write. */
export const ROOM = 1024 * 1024;

type Local = Pick<Storage, "getItem" | "removeItem" | "key" | "length">;

export const parsedOf = (key: string): ParsedKey | null => parseKey(parseFiled(key)?.key ?? key);
export const placeOf = (workspaceId: string, path: string) => `${workspaceId}\u001f${path.split("::superseded::")[0]!}`;

/** The notes with a draft or a queued edit, anybody's: what is sent of those depends on their live-sync record being here. */
export function typedIn(records: Iterable<readonly [key: string, raw: string]>): Set<string> {
  const typed = new Set<string>();
  for (const [key, raw] of records) {
    const parsed = parsedOf(key);
    if (parsed === null) continue;
    if (parsed.kind === "draft") typed.add(placeOf(parsed.workspaceId, parsed.path));
    if (parsed.kind === "outbox") for (const write of parseOutbox(raw, parsed.workspaceId).writes) typed.add(placeOf(parsed.workspaceId, write.path));
  }
  return typed;
}

/**
 * The saved copies of notes on the disk, among the keys `mayDrop` allows. Every note opened leaves its live-sync record
 * behind, and one with nothing left to send is only a copy (`clearSavedRecords`): it is read again from the server.
 * Never a waiting edit, a draft, a meeting, or the record of a note with a draft or a queued edit. `unwritten` is what
 * isn't in the store yet and counts as if it were.
 */
export function copiesIn(
  storage: Local,
  mayDrop: (key: string) => boolean,
  unwritten: Iterable<readonly [key: string, raw: string]>,
): [key: string, raw: string][] {
  const records: [key: string, raw: string][] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    const raw = key === null || parsedOf(key) === null ? null : storage.getItem(key);
    if (key !== null && raw !== null) records.push([key, raw]);
  }
  const typed = typedIn([...records, ...unwritten]);
  return records.filter(([key, raw]) => {
    const { kind, workspaceId, path } = parsedOf(key)!;
    return mayDrop(key) &&
      (kind === "note" || kind === "listing" || (kind === "collaboration" && !typed.has(placeOf(workspaceId, path)) && !liveRecordWaits(raw)));
  });
}

/**
 * Room in a full browser: saved copies of notes go (`copiesIn`), the largest first, until `size` characters and some to
 * spare fit. Answers what went, so that it can be put back if it was for nothing.
 */
export function makeRoom(
  storage: Local,
  size: number,
  mayDrop: (key: string) => boolean,
  unwritten: Iterable<readonly [key: string, raw: string]>,
): Map<string, string> {
  const copies = copiesIn(storage, mayDrop, unwritten).sort((a, b) => b[1].length - a[1].length);
  const gone = new Map<string, string>();
  let freed = 0;
  for (const [key, raw] of copies) {
    if (freed >= size + ROOM) break;
    // Another tab may have typed into it since it was read.
    if (storage.getItem(key) !== raw) continue;
    storage.removeItem(key);
    freed += key.length + raw.length;
    gone.set(key, raw);
  }
  return gone;
}
