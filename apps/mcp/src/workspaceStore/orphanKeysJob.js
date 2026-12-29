/**
 * The background job that reports id keys no row names (SUPA-484, `store/orphanKeys.js`), run from the workspace
 * object's one alarm like its other jobs (`workspaceStore.js` `runIfDue`, `dueTimes.js`). It deletes nothing: such
 * bytes may be the only copy of someone's words.
 *
 * It runs only where the object holds the tree (`home` is OBJECT, the same condition a keyed create needs): then the
 * object's own rows are the answer to "is this id held". Elsewhere the control plane holds the rows and this job
 * does nothing. A full pass is spread over runs: each run lists at most `maxKeys` keys and resumes from its cursor
 * next time, so one alarm never reads a whole large workspace.
 *
 * The next run's deadline, the cursor and the last sweep time live in the object's own SQL (`ws_orphan_keys`), so an
 * object restart keeps the schedule and resumes a capped pass where it stopped rather than starting over from memory.
 */

import { HOMES } from "./api.js";
import { reportOrphanKeys } from "../store/orphanKeys.js";

/** How often a pass starts again once it has finished. */
export const ORPHAN_SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;
/** Keys one run may list. */
export const ORPHAN_RUN_MAX_KEYS = 500;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_orphan_keys (id INTEGER PRIMARY KEY CHECK (id = 1), due_at INTEGER NOT NULL, swept_at INTEGER, cursor TEXT)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : [...(cursor ?? [])]);

/**
 * `{wake, run, state}` for the object's due table. `sql` is the object's SQL (its `ws_rows` table names each note id);
 * `objects` is the object's own bytes store (`texStore/objects.js` `texObjects`: `list` and `delete`); `home()` says
 * where the tree is held. `now` and `log` are injectable for tests.
 */
export function orphanKeysJob({ sql, objects, home, now = Date.now, log = (event, fields) => console.log(JSON.stringify({ event, ...fields })), maxKeys = ORPHAN_RUN_MAX_KEYS, graceMs = undefined }) {
  for (const statement of SCHEMA) sql.exec(statement);
  // The first pass waits one interval from when the object made the job. Once written, the row keeps the deadline
  // across a restart instead of resetting it from the new instance's clock.
  const madeAt = now();
  sql.exec("INSERT OR IGNORE INTO ws_orphan_keys (id, due_at, swept_at, cursor) VALUES (1, ?, NULL, NULL)", madeAt + ORPHAN_SWEEP_EVERY_MS);
  const row = () => all(sql.exec("SELECT due_at, swept_at, cursor FROM ws_orphan_keys WHERE id = 1"))[0] ?? null;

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
      const held = row();
      return typeof held?.due_at === "number" ? held.due_at : null;
    },
    /**
     * One run: at most `maxKeys` keys, from the cursor the last run left. Report only: nothing is deleted or moved.
     * The cursor is written to the object's SQL after each page, so an interrupted run resumes from that page.
     * The log carries counts, never a key or a note id.
     */
    async run() {
      if (!homeHere()) return { orphans: [], listed: 0, next: null };
      const held = row();
      const after = typeof held?.cursor === "string" ? held.cursor : undefined;
      const result = await reportOrphanKeys(objects, {
        holds,
        now: now(),
        maxKeys,
        after,
        ...(graceMs === undefined ? {} : { graceMs }),
        onPage: ({ next }) => {
          sql.exec("UPDATE ws_orphan_keys SET cursor = ? WHERE id = 1", next);
        },
      });
      const at = now();
      sql.exec(
        "UPDATE ws_orphan_keys SET cursor = ?, swept_at = ?, due_at = ? WHERE id = 1",
        result.next,
        at,
        at + ORPHAN_SWEEP_EVERY_MS,
      );
      if (result.orphans.length > 0) log("orphan_keys_reported", { orphans: result.orphans.length, listed: result.listed, more: result.next !== null });
      return result;
    },
    /** The persisted state, for tests and the operator's readout. */
    state() {
      const held = row();
      return held === null ? null : { dueAt: held.due_at, sweptAt: held.swept_at, cursor: held.cursor ?? null };
    },
  };
}
