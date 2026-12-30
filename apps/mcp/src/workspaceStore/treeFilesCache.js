/**
 * The control plane's tree listing (`ws.rows.files`), kept in the workspace object until anything in it changes
 * (gateway object overload, 2026-12-09, `projects/gateway-do-overload`). The control plane pages the same tree
 * tens of thousands of times a day for one busy workspace, and each page re-stamped every row's version and
 * re-read the rows: the largest single load on the object. A page asked again, with nothing written since, is the
 * same page, so it is answered from memory.
 *
 * "Nothing written since" is SQLite's own count of rows changed on this object's connection (`total_changes()`):
 * any insert, update or delete in any table moves it, a row, a body, a rule, a stamp, so no write path has to
 * remember to clear the cache. A count that cannot be read keeps nothing. The cache is per object instance, small,
 * and gone when the object sleeps.
 *
 * Off unless `CONTEXT_BATCH_READS` covers this workspace (`http/batchReads.js`), by the handle its members' rows
 * name.
 */
import { batchReadsCover } from "../http/batchReads.js";

/** Pages kept at most between writes. */
export const TREE_PAGES_KEPT = 32;
/** Rows across every kept page at most: one page holds up to 1,000. */
export const TREE_ROWS_KEPT = 8000;

/** SQLite's count of rows changed on this connection, or null when it cannot be read. */
export function changeCount(sql) {
  try {
    const row = sql.exec("SELECT total_changes() AS n").toArray()[0];
    const n = row?.n;
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

function keyOf(fields) {
  return JSON.stringify([fields.after ?? null, fields.limit ?? null, fields.root ?? null, fields.audience ?? "member"]);
}

/** The workspace's handle, as its members' rows hold it; null until a member write has said. */
function slugOf(store) {
  const identity = store.members?.getMeta?.("identity");
  return typeof identity?.slug === "string" ? identity.slug : null;
}

/**
 * The cache for one object, over its deployment's `env`. `listing(store, fields, build)` answers from memory when the same page was built with
 * no change since, else calls `build()` (which may write: the version stamp) and keeps what it returns.
 */
export function treeFilesCache({ env = null, pages = TREE_PAGES_KEPT, rows = TREE_ROWS_KEPT } = {}) {
  /** @type {Map<string, {at: number, answer: any, size: number}>} */
  const kept = new Map();
  let held = 0;
  let toldNoCount = false;
  const drop = (key) => {
    const entry = kept.get(key);
    if (entry === undefined) return;
    held -= entry.size;
    kept.delete(key);
  };
  return {
    stats: () => ({ pages: kept.size, rows: held }),
    /** @param {any} store @param {Record<string, any>} fields @param {() => any} build */
    listing(store, fields, build) {
      if (!store.sql || !batchReadsCover(env, slugOf(store))) return build();
      const key = keyOf(fields);
      const before = changeCount(store.sql);
      const entry = kept.get(key);
      if (entry !== undefined && before !== null && entry.at === before) return entry.answer;
      drop(key);
      const answer = build();
      const after = changeCount(store.sql);
      if (after === null) {
        if (!toldNoCount) console.log(JSON.stringify({ event: "tree_files_cache_no_count" }));
        toldNoCount = true;
        return answer;
      }
      // Anything changed since an entry was kept makes it stale: let them all go at once.
      for (const [other, value] of kept) if (value.at !== after) drop(other);
      const size = Array.isArray(answer?.rows) ? answer.rows.length : 0;
      // A walk larger than the cache would evict the first pages just before the next walk needs them.
      // Serve overflow pages without displacing the pages this revision has already cached.
      if (kept.size >= pages || held + size > rows) return answer;
      kept.set(key, { at: after, answer, size });
      held += size;
      return answer;
    },
  };
}
