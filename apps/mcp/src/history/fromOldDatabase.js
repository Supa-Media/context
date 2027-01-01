/**
 * The replay's lines from the search database they used to live in (D1), copied once into the workspace's own tables.
 *
 * Nearly every row is rebuilt from the workspace's storage (`backfill.js`). A change made in the app is the exception:
 * it is written to `activity.md` alone, so once its line falls off that file's end, only the old database says it. The
 * mirrored lines are therefore carried over as they are, with the time they begin (`activityFrom`), so the audit trail
 * is read again only from before it, exactly as it was. Nothing is written to the old database.
 *
 * It runs behind a change's response, before a replay's backfill, and once from the control plane for a workspace
 * nobody uses (`searchStoreDoor.js` `handleHistoryCopy`), a page at a time, each page kept with its place.
 * `history_copied` ends it for good. This file goes when the old databases do.
 */

import { MAX_ENTRIES } from "../../../../packages/shared/src/activity.cjs";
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
  if (!budget.take(2)) return false;
  const said = await old.query("SELECT key, value FROM index_state WHERE key IN (?1, ?2)", [HISTORY_STATE.activityFrom, HISTORY_STATE.mirrorFrom]);
  const oldTime = (key) => Number(said.find((row) => row.key === key)?.value ?? NaN);
  const began = oldTime(HISTORY_STATE.activityFrom);
  if (!Number.isFinite(began)) return await finish([]);
  const oldMirror = oldTime(HISTORY_STATE.mirrorFrom);
  const mirrored = await mirroredFrom(client, state, oldMirror);
  // Carried before the file was ever mirrored here (`searchStoreDoor.js`): its first mirror then replaces the old one's span.
  const span = state.mirrorFrom === null && Number.isFinite(oldMirror) ? setStateStatements({ [HISTORY_STATE.mirrorFrom]: oldMirror }) : [];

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
        ...span,
      ]);
    }
    after = rows.at(-1).id;
    await client.runAll([...ensureStatements(), ...insertStatements(kept), ...setStateStatements({ [HISTORY_STATE.copyAfter]: after })]);
  }
}

/**
 * Where the tables' own mirror of `activity.md` takes over: its first one's start. A file under its cap has lost no
 * line since the old database last mirrored it, so that mirror's start is used where it is earlier: a merge may have
 * moved the file's oldest line forward since, and both copies of it would stay.
 */
async function mirroredFrom(client, state, oldMirror) {
  const own = Math.min(state.activityFrom ?? Number.MAX_SAFE_INTEGER, state.mirrorFrom ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isFinite(oldMirror) || state.mirrorFrom === null) return own;
  const [{ n }] = await client.query("SELECT count(*) AS n FROM history_events WHERE source = 'activity' AND at >= ?1", [own]);
  return Number(n) < MAX_ENTRIES ? Math.min(own, oldMirror) : own;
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
