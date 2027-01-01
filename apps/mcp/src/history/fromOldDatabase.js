/**
 * The replay's lines from the search database they used to live in (D1), copied once into the workspace's own tables.
 *
 * Nearly every row is rebuilt from the workspace's storage (`backfill.js`). A change made in the app is the exception:
 * it is written to `activity.md` alone, so once its line falls off that file's end, only the old database says it. The
 * mirrored lines are therefore carried over as they are, with the time they begin (`activityFrom`), so the audit trail
 * is read again only from before it, exactly as it was. Nothing is written to the old database.
 *
 * It runs behind a change's response and before a replay's backfill, a page at a time, each page kept with its place.
 * `history_copied` ends it for good. This file goes when the old databases do.
 */

import { createD1Client } from "../search/d1/client.js";
import { HISTORY_STATE, auditBoundary, ensureStatements, insertStatements, lowerStatement, readHistoryState, setStateStatements } from "./table.js";

/** Lines asked for at once; halved while an answer is too large for the database's client. */
const PAGE = 400;
const COLUMNS = ["id", "at", "source", "kind", "paths", "moves", "n", "tool", "by", "via", "agent", "team"];

function oldClientOf(store) {
  if (!store?.searchIndex || typeof store.searchIndex !== "object") return null;
  try {
    return createD1Client(store.searchIndex);
  } catch {
    return null;
  }
}

/** Whether this workspace still has lines to carry over, from `readHistoryState`'s answer. */
export function copyWaits(store, state) {
  return !state.copied && oldClientOf(store) !== null;
}

/**
 * Carry the lines over, as far as `budget` goes. Answers whether it is finished. Throws when the old database or the
 * tables do not answer; the next change or replay carries on from the page kept last.
 */
export async function copyOldHistory(store, client, { budget = { take: () => true } } = {}) {
  const old = oldClientOf(store);
  if (old === null || !budget.take(2)) return old === null;
  const state = await readHistoryState(client);
  if (state.copied) return true;
  const finish = async (statements) => {
    await client.runAll([...ensureStatements(), ...statements, ...setStateStatements({ [HISTORY_STATE.copied]: 1, [HISTORY_STATE.copyAfter]: null })]);
    return true;
  };
  const tables = await ask(() => old.query("SELECT name FROM sqlite_master WHERE name IN ('history_events', 'index_state')"));
  if (tables === null || tables.length < 2) return await finish([]);
  if (!budget.take()) return false;
  const began = Number((await old.query("SELECT value FROM index_state WHERE key = ?1", [HISTORY_STATE.activityFrom]))[0]?.value ?? NaN);
  if (!Number.isFinite(began)) return await finish([]);
  // From here on `activity.md`'s own mirror says it: the same lines, merged since.
  const mirrored = state.mirrorFrom ?? state.activityFrom ?? Number.MAX_SAFE_INTEGER;

  let after = state.copyAfter ?? "activity:";
  for (let size = PAGE; ; ) {
    if (!budget.take(2)) return false;
    let rows;
    try {
      // `;` is the character after `:`, so the range is every mirrored line and nothing else.
      rows = await old.query(`SELECT ${COLUMNS.join(", ")} FROM history_events WHERE id > ?1 AND id < 'activity;' ORDER BY id LIMIT ?2`, [after, size]);
    } catch (error) {
      if (error?.failureCause !== "oversize" || size === 1) throw error;
      size = Math.ceil(size / 2);
      continue;
    }
    const kept = rows.filter((row) => Number(row.at) < mirrored).map((row) => COLUMNS.map((name) => row[name] ?? null));
    if (rows.length < size) {
      return await finish([
        ...insertStatements(kept),
        // Audit records from after the lines begin would say them twice, and the walk starts below that point.
        { sql: "DELETE FROM history_events WHERE source = 'audit' AND at >= ?1", params: [began] },
        lowerStatement(HISTORY_STATE.activityFrom, began),
        { sql: "UPDATE index_state SET value = min(value, ?2) WHERE key = ?1", params: [HISTORY_STATE.auditBelow, auditBoundary(began)] },
      ]);
    }
    after = rows.at(-1).id;
    await client.runAll([...ensureStatements(), ...insertStatements(kept), ...setStateStatements({ [HISTORY_STATE.copyAfter]: after })]);
  }
}

/** A database that is not there has nothing to carry over; any other failure is the caller's. */
async function ask(work) {
  try {
    return await work();
  } catch (error) {
    if (error?.code === "NOT_FOUND") return null;
    throw error;
  }
}
