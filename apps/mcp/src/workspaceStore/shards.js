/**
 * The @supa object split, M1: which of a workspace's shard objects holds a note's path
 * (`projects/gateway-do-overload/split.md`, Steve Jobs's decision t_a842, 2026-12-10).
 *
 * A Durable Object runs one call at a time, so every request to `workspace:<workspaceId>` queues behind every other
 * one in that object: at the 10 PM bot peak that queue was 969 overloaded errors in an hour against a 100/day target.
 * More objects is the only lever that raises concurrency, so a workspace's notes are split over four shard objects,
 * `workspace:<workspaceId>:<n>` (`api.js` `workspaceObjectName`), beside the root `workspace:<workspaceId>`.
 *
 * - The shard key is a note path's first segment. A note at the workspace's root (no folder) is the segment `.`.
 * - The map is fixed at nine entries, carried whole on the binding beside `notesHome` / `notesBackfilledAt`
 *   (`shardMap`, with `shardMapVersion`), never a hash that moves when names change and never one bare shard number:
 *   orient and `rows.list` need the whole map (M3).
 * - A first segment the map does not name goes to the default shard, `DEFAULT_SHARD`.
 * - A key that is not a note path stays on the root object, as today.
 *
 * Everything here is behind the flag `gateway.workspace-shards`, off on merge (`store/workspaceShards.js`).
 */

/** The flag that turns shard routing on for a person (`packages/shared/src/texShared/flags.cjs`). */
export const WORKSPACE_SHARDS_FLAG = "gateway.workspace-shards";
/** Shards per workspace, beside the root. */
export const SHARD_COUNT = 4;
/** Where a first segment the map does not name goes (a new top-level folder). */
export const DEFAULT_SHARD = 0;
/** The map's size: fixed, so a map that names more or fewer is refused, never half-read. */
export const SHARD_MAP_ENTRIES = 9;
/** The segment a note with no folder (`about.md`) is keyed by. */
export const ROOT_FILES = ".";

/**
 * The map the backfill writes for a workspace unless it is told otherwise (`split.md` "The shape"): `bots/` alone on
 * one shard because the bot mail is most of the peak, the rest spread over the other three. Frozen; the map a request
 * routes by is always the binding's (`shardMapOf`), never this one.
 */
export const DEFAULT_SHARD_MAP = Object.freeze(
  [
    { segment: ROOT_FILES, shard: 0 },
    { segment: "inbox", shard: 0 },
    { segment: "resources", shard: 0 },
    { segment: "areas", shard: 1 },
    { segment: "products", shard: 1 },
    { segment: "bots", shard: 2 },
    { segment: "projects", shard: 3 },
    { segment: "archive", shard: 3 },
    { segment: "tex", shard: 3 },
  ].map((entry) => Object.freeze(entry)),
);

const SEGMENT = /^(?:\.|[^/\0]{1,255})$/;
const isShard = (value) => Number.isInteger(value) && value >= 0 && value < SHARD_COUNT;

/**
 * The binding's map as `{version, map}` (`map`: first segment → shard), or `null` where the binding carries none or
 * one that is not exactly nine distinct entries naming shards `0`..`SHARD_COUNT - 1` under a positive version. A
 * malformed map routes nothing, so a bad control-plane answer reads the root as today.
 *
 * @param {{shardMap?: unknown, shardMapVersion?: unknown}|null|undefined} binding
 */
export function shardMapOf(binding) {
  const entries = binding?.shardMap;
  const version = binding?.shardMapVersion;
  if (!Number.isInteger(version) || version < 1) return null;
  if (!Array.isArray(entries) || entries.length !== SHARD_MAP_ENTRIES) return null;
  const map = new Map();
  for (const entry of entries) {
    if (typeof entry?.segment !== "string" || !SEGMENT.test(entry.segment) || entry.segment === ".." || !isShard(entry.shard)) return null;
    if (map.has(entry.segment)) return null;
    map.set(entry.segment, entry.shard);
  }
  return { version, map };
}

/** A note path's first segment: `areas` for `areas/foo.md`, `.` for a note at the root. `null` for no path. */
export function segmentOf(path) {
  if (typeof path !== "string" || path === "") return null;
  const trimmed = path.startsWith("/") ? path.slice(1) : path;
  if (trimmed === "") return null;
  const slash = trimmed.indexOf("/");
  return slash === -1 ? ROOT_FILES : trimmed.slice(0, slash);
}

/**
 * The shard a note path lives on under `map` (from `shardMapOf`). A first segment the map does not name is the
 * default shard; `null` only for something that is not a path at all, which the caller sends to the root.
 *
 * @param {Map<string, number>} map
 * @param {unknown} path
 */
export function shardOfPath(map, path) {
  const segment = segmentOf(path);
  if (segment === null) return null;
  return map.has(segment) ? map.get(segment) : DEFAULT_SHARD;
}
