/**
 * The background job that reports id keys no row names (SUPA-484, `store/orphanKeys.js`), run from the workspace
 * object's one alarm like its other jobs (`workspaceStore.js` `runIfDue`, `dueTimes.js`). It deletes nothing: such
 * bytes may be the only copy of someone's words.
 *
 * It runs only where the object holds the tree (`home` is OBJECT, the same condition a keyed create needs): then the
 * object's own rows are the answer to "is this id held". Elsewhere the control plane holds the rows and this job
 * does nothing. A full pass is spread over runs: each run lists at most `maxKeys` keys and resumes from its cursor
 * next time, so one alarm never reads a whole large workspace.
 */

import { HOMES } from "./api.js";
import { reportOrphanKeys } from "../store/orphanKeys.js";

/** How often a pass starts again once it has finished. */
export const ORPHAN_SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;
/** Keys one run may list. */
export const ORPHAN_RUN_MAX_KEYS = 500;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : [...(cursor ?? [])]);

/**
 * `{wake, run, state}` for the object's due table. `sql` is the object's SQL (its `ws_rows` table names each note id);
 * `objects` is the object's own bytes store (`texStore/objects.js` `texObjects`: `list` and `delete`); `home()` says
 * where the tree is held. `now` and `log` are injectable for tests.
 */
export function orphanKeysJob({ sql, objects, home, now = Date.now, log = (event, fields) => console.log(JSON.stringify({ event, ...fields })), maxKeys = ORPHAN_RUN_MAX_KEYS, graceMs = undefined }) {
  // The first pass waits one interval from when the object made the job, so a new object arms no extra alarm at once.
  const madeAt = now();
  let sweptAt = null;
  let resumeAfter = undefined;

  // The ids of the rows held here, gone ones included: a trashed note keeps its id until its row is retired.
  const holds = async (ids) => {
    const held = new Set();
    for (const id of ids) {
      if (all(sql.exec("SELECT note_id FROM ws_rows WHERE note_id = ? LIMIT 1", id)).length > 0) held.add(id);
    }
    return held;
  };

  const homeHere = () => home() === HOMES.OBJECT;

  return {
    /** When the job is next due, or null while the tree is not held here. */
    wake() {
      if (!homeHere()) return null;
      return (sweptAt ?? madeAt) + ORPHAN_SWEEP_EVERY_MS;
    },
    /**
     * One run: at most `maxKeys` keys, from the cursor the last run left. Report only: nothing is deleted or moved.
     * The log carries counts, never a key or a note id.
     */
    async run() {
      if (!homeHere()) return { orphans: [], listed: 0, next: null };
      const result = await reportOrphanKeys(objects, {
        holds,
        now: now(),
        maxKeys,
        after: resumeAfter,
        ...(graceMs === undefined ? {} : { graceMs }),
      });
      resumeAfter = result.next ?? undefined;
      sweptAt = now();
      if (result.orphans.length > 0) log("orphan_keys_reported", { orphans: result.orphans.length, listed: result.listed, more: result.next !== null });
      return result;
    },
  };
}
