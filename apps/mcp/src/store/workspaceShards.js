/**
 * The object split's router (M1 of `projects/gateway-do-overload/split.md`): a request's workspace client whose note
 * reads go to the note's shard object, with no call to the root object.
 *
 * On only where all of these hold, else `workspaceShardsFor` answers `null` and the request builds the one root
 * client exactly as before (the flag off is byte-for-byte today's path):
 * - the session's person has the flag `gateway.workspace-shards` (`flags.js`, off for everyone on merge);
 * - the binding says the notes live in the object and were backfilled (`notesHome: "object"`, `notesBackfilledAt`);
 * - the binding carries a whole, valid shard map and its version (`shardMap`, `shardMapVersion`: `shards.js`
 *   `shardMapOf`), which the control plane serves only for a workspace whose shards were backfilled.
 *
 * What routes to a shard in M1, every one picked from the path's first segment and the binding's map, never by
 * asking the root:
 * - `rows.lookup` whose paths all map to one shard; `collab.read` by its path; `collab.readMany` whose paths all
 *   map to one shard;
 * - `readNote({path, ...reader})`: a note's row and Markdown in one shard call (`ws.rows.lookup` with `withBody`,
 *   `workspaceStore/lookupBody.js`);
 * - `bodies.get` / `bodies.head` of a note key a shard answered for in this request (its row named the key).
 *
 * Everything else is the root's, unchanged: a lookup spanning shards (the merge is M3's fan-out), a key no shard
 * named, every write (M2 lands writes and access changes on every affected shard), and every non-note call. A write
 * to a key forgets the shard it was read from, so a read after a write in the same request reads where it was written.
 */

// The shared flag list directly, not the gateway's `flags.js` wrapper: a Convex test imports `sessionStore.js`, so an
// import of `flags.js` here would make Convex reach it and fail the email worker's CI path-gate check.
import { isFlagId } from "../../../../packages/shared/src/flags.cjs";

/** `flags.js` `flagOn`, the same lookup with no call. */
const flagOn = (session, flagId) => isFlagId(flagId) && Array.isArray(session?.flags) && session.flags.includes(flagId);
import { HOMES, workspaceClient } from "../workspaceStore/api.js";
import { WORKSPACE_SHARDS_FLAG, shardMapOf, shardOfPath } from "../workspaceStore/shards.js";

/**
 * The binding's shard map where this session routes by it, else `null` (see the header for when).
 *
 * @param {{session: object, binding: object, isOn?: (session: object, flagId: string) => boolean}} options
 * @returns {{version: number, map: Map<string, number>}|null}
 */
export function workspaceShardsFor({ session, binding, isOn = flagOn }) {
  if (!isOn(session, WORKSPACE_SHARDS_FLAG)) return null;
  if (binding?.notesHome !== HOMES.OBJECT || typeof binding.notesBackfilledAt !== "number") return null;
  return shardMapOf(binding);
}

/** The one shard every path maps to, or `null` where they span shards or any is not a path. */
function oneShard(map, paths) {
  if (!Array.isArray(paths) || paths.length === 0) return null;
  let shard = null;
  for (const path of paths) {
    const each = shardOfPath(map, path);
    if (each === null || (shard !== null && each !== shard)) return null;
    shard = each;
  }
  return shard;
}

/**
 * The workspace client a sharded request uses in place of `workspaceClient(env, workspaceId)`.
 *
 * @param {object} env the Worker's env (`WORKSPACE_STORE`)
 * @param {string} workspaceId
 * @param {{version: number, map: Map<string, number>}} shards from `workspaceShardsFor`
 * @param {{root?: object|null, clientFor?: (shard: number) => object|null}} [seams] for tests: the root's and the shards' clients
 */
export function shardedWorkspaceClient(env, workspaceId, shards, { root = undefined, clientFor = undefined } = {}) {
  const rootClient = root === undefined ? workspaceClient(env, workspaceId) : root;
  if (!rootClient || !shards || !(shards.map instanceof Map)) return rootClient;
  const opened = new Map();
  const shardClient = (shard) => {
    if (!opened.has(shard)) opened.set(shard, clientFor ? clientFor(shard) : workspaceClient(env, workspaceId, { shard }));
    return opened.get(shard);
  };
  // Which shard answered for a note key in this request: a row a shard found names its key, and that key's bytes are
  // on the same shard. A key no shard named is read from the root, which keeps every body (`split.md` "Migration").
  const keyShard = new Map();
  const remember = (shard, rows) => {
    for (const row of Array.isArray(rows) ? rows : []) if (row?.found === true && typeof row.key === "string") keyShard.set(row.key, shard);
  };
  const forget = (keys) => {
    for (const key of Array.isArray(keys) ? keys : [keys]) keyShard.delete(key);
  };

  const lookup = async (fields) => {
    const shard = oneShard(shards.map, fields?.paths);
    if (shard === null) return await rootClient.rows.lookup(fields);
    const answer = await shardClient(shard).rows.lookup(fields);
    remember(shard, answer?.rows);
    return answer;
  };

  const collab = {
    ...rootClient.collab,
    read: async (fields) => {
      // `start: true` (the app opening a note to edit) starts the note's editing history: a write, so the root's until
      // M2 lands writes on the shards.
      const shard = fields?.start === true ? null : shardOfPath(shards.map, fields?.path);
      if (shard === null) return await rootClient.collab.read(fields);
      const answer = await shardClient(shard).collab.read(fields);
      if (answer?.served === true && typeof fields?.key === "string") keyShard.set(fields.key, shard);
      return answer;
    },
    readMany: async (fields) => {
      const shard = fields?.start === true ? null : oneShard(shards.map, fields?.paths);
      return shard === null ? await rootClient.collab.readMany(fields) : await shardClient(shard).collab.readMany(fields);
    },
  };

  const reads = new Set(["get", "head"]);
  const writes = new Set(["put", "delete"]);
  const bodies = new Proxy(rootClient.bodies, {
    get(target, prop) {
      if (reads.has(prop)) {
        return async (key, ...rest) => {
          const shard = keyShard.get(key);
          return shard === undefined ? await target[prop](key, ...rest) : await shardClient(shard).bodies[prop](key, ...rest);
        };
      }
      if (writes.has(prop)) {
        return async (key, ...rest) => {
          forget(key);
          return await target[prop](key, ...rest);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  return {
    ...rootClient,
    bodies,
    rows: { ...rootClient.rows, lookup },
    collab,
    /** The map this client routes by, for logs and the tests: its version and which shard a path goes to. */
    shards: { version: shards.version, of: (path) => shardOfPath(shards.map, path) },
    /**
     * One note's row and Markdown from its shard, in one call and with no root call: the lookup carries the body
     * (`withBody`), judged by the reader's own rules in the shard as the root judges them today. `{found: false}` for
     * a note the reader may not see or that is not there, the same answer either way.
     */
    readNote: async ({ path, ...reader }) => {
      const shard = shardOfPath(shards.map, path);
      const client = shard === null ? rootClient : shardClient(shard);
      const answer = await client.rows.lookup({ ...reader, paths: [path], withBody: true });
      const row = Array.isArray(answer?.rows) ? answer.rows[0] : null;
      if (shard !== null) remember(shard, answer?.rows);
      if (row?.found !== true) return { found: false, accessVersion: answer?.accessVersion ?? null };
      return { found: true, row, body: row.body ?? null, accessVersion: answer?.accessVersion ?? null, shard };
    },
  };
}
