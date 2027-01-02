import { opsOf, type Outbox, type PendingOp } from "./outbox";
import { isFolderOp, within } from "./outboxPaths";

/**
 * Every note and folder a phone holds, by name only.
 *
 * The listings say what the folders on screen hold. Links, addresses, search by
 * name and "Move to" need the rest, and need nothing of it but names.
 */
export interface DeviceNames {
  paths: readonly string[];
  /** Every folder, empty ones included, without the top. */
  folders: readonly string[];
}

/** The names as the copy holds them. `listedAt` is when the complete walk behind them started, `0` for none. */
export interface HeldNames extends DeviceNames {
  listedAt: number;
}

export const NO_NAMES: DeviceNames = { paths: [], folders: [] };

/** `named` and every folder a path is in. */
export function foldersAbove(paths: Iterable<string>, named: Iterable<string>): string[] {
  const folders = new Set<string>();
  const add = (path: string) => {
    for (let at = path; at !== "" && !folders.has(at); at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) folders.add(at);
  };
  for (const folder of named) add(folder);
  for (const path of paths) add(path.slice(0, Math.max(0, path.lastIndexOf("/"))));
  return [...folders];
}

/** Without `path`, and without what is in it where it is a folder. The same object when it held neither. */
export function withoutNames(names: DeviceNames, path: string): DeviceNames {
  const paths = names.paths.filter((each) => !within(each, path));
  const folders = names.folders.filter((each) => !within(each, path));
  return paths.length === names.paths.length && folders.length === names.folders.length ? names : { paths, folders };
}

/** With `from` at `to`, and what is in it where it is a folder. */
export function movedNames(names: DeviceNames, from: string, to: string): DeviceNames {
  const moved = (each: string) => (within(each, from) ? to + each.slice(from.length) : each);
  if (![...names.paths, ...names.folders].some((each) => within(each, from))) return names;
  return { paths: [...new Set(names.paths.map(moved))], folders: [...new Set(names.folders.map(moved))] };
}

/** In the order the drain sends them, as `overlayListings` lays them: folder moves and removals last. */
function queued(outbox: Outbox): PendingOp[] {
  const last = (op: PendingOp) => (isFolderOp(op) ? 1 : 0);
  return [...opsOf(outbox)].sort((a, b) => last(a) - last(b) || a.queuedAt - b.queuedAt);
}

/** The names with the queue's renames, moves, removals and new notes applied, as the listings are drawn with them. */
export function overlayNames(names: DeviceNames, outbox: Outbox): DeviceNames {
  // Nothing held by name here: the listings have it all, and the queue is laid over those.
  if (names.paths.length === 0 && names.folders.length === 0) return names;
  const ops = queued(outbox);
  const creates = outbox.writes.filter((write) => write.baseEtag === null);
  if (ops.length === 0 && creates.length === 0) return names;
  // A new note is queued under the name its folder had, so a folder moved or removed after takes it along.
  let paths = [...names.paths, ...creates.map((create) => create.path)];
  let folders = [...names.folders];
  for (const op of ops) {
    if (op.kind === "folder") {
      folders.push(op.path);
      continue;
    }
    const to = op.kind === "move" || op.kind === "folderMove" ? op.to : undefined;
    const carried = (each: string): string[] => (!within(each, op.path) ? [each] : to === undefined ? [] : [to + each.slice(op.path.length)]);
    paths = paths.flatMap(carried);
    if (isFolderOp(op)) folders = folders.flatMap(carried);
  }
  return { paths: [...new Set(paths)], folders: foldersAbove([], folders) };
}
