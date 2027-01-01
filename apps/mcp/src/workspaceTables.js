/**
 * A workspace's own derived tables: the replay's history (`history/table.js`) and the Messages backup's index
 * (`communications/textsIndex.js`), in one SQLite Durable Object per workspace, `tables:<workspaceId>`.
 *
 * They lived in the per-context search database on D1, which the control plane set up and whose token rode on every
 * binding. Nothing else needs that database once search is answered by the workspace's objects, and a self-hosted
 * gateway had none, so it had no replay past a week and no texts index.
 *
 * ## An object of its own, holding nothing else
 *
 * It is an instance of `SearchStore`'s class under another name, so a deployment needs no new binding. That instance
 * never holds a note: it answers only the operations here, and refuses them where a search copy exists. So the SQL the
 * gateway's own code sends can only ever reach these tables. Every value travels as a parameter, and the object answers
 * only this Worker.
 *
 * ## Disposable
 *
 * Rows are rebuilt from the workspace's own storage (`history/backfill.js`, `textsCatchUp`), but for the replay's
 * oldest lines of changes made in the app, which were carried over (`history/fromOldDatabase.js`). Deleting the
 * workspace empties the object and closes it; deleting the Messages backup empties the texts alone
 * (`searchStoreDoor.js`).
 */

import { objectByName } from "./objectPlace.js";
import { hasTable } from "./workspaceStore/hasTable.js";

export const TABLES_OP = "ss.tables";
/** Rows one statement may answer with, far past the longest page a reader asks for (`HISTORY_PAGE_ROWS`). */
const MOST_ROWS = 5_000;

/** How long a statement is waited for, as the database before it was: past this a reader answers without the tables. */
export const TABLES_TIMEOUT_MS = 8_000;

const rowsOf = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The one name per workspace. */
export function tablesObjectName(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(workspaceId)) throw new TypeError("tables belong to one workspace");
  return `tables:${workspaceId}`;
}

/**
 * The gateway's client, `null` without the binding: `query(sql, params)` answers rows, and `runAll(statements)` runs
 * every statement or none. `wipe()` empties and closes the object; `eraseTexts()` empties the texts alone.
 */
export function workspaceTablesClient(env, workspaceId, { timeoutMs = TABLES_TIMEOUT_MS } = {}) {
  const namespace = env?.SEARCH_STORE;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  const name = tablesObjectName(workspaceId);
  const ask = async (fields) => {
    const response = await objectByName(namespace, name).fetch(
      new Request("https://search-store.internal/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: TABLES_OP, workspaceId, ...fields }),
      }),
    );
    const answer = await response.json().catch(() => null);
    if (!response.ok || answer?.ok !== true) throw new Error(typeof answer?.error === "string" ? answer.error : `tables answered ${response.status}`);
    return answer;
  };
  return {
    query: async (sql, params = []) => (await inTime(ask({ statements: [{ sql, params }], rows: true }), timeoutMs)).rows,
    runAll: async (statements) => {
      if (statements.length > 0) await inTime(ask({ statements }), timeoutMs);
    },
    wipe: () => ask({ wipe: true }),
    eraseTexts: () => ask({ eraseTexts: true }),
  };
}

/** `work`'s answer, or a throw once `ms` have passed. The work itself is left to land or not. */
async function inTime(work, ms) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("tables did not answer in time")), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const TEXTS_TABLES = ["texts_records", "texts_fts"];

/** Inside the object: one `ss.tables` call. Synchronous, so calls never interleave. */
export function serveTables(storage, fields) {
  const { sql } = storage;
  const has = (name) => hasTable(sql, name);
  const refuse = (error, status) => Response.json({ ok: false, error }, { status });
  // The search copy of the workspace's notes is another instance's; statements never run beside it.
  if (has("ss_notes")) return refuse("not_a_tables_object", 400);
  if (fields.wipe === true) {
    storage.transactionSync(() => {
      for (const table of ["history_events", "index_state", ...TEXTS_TABLES]) sql.exec(`DROP TABLE IF EXISTS ${table}`);
      sql.exec("CREATE TABLE IF NOT EXISTS tables_closed (at INTEGER NOT NULL)");
    });
    return Response.json({ ok: true, empty: !["history_events", ...TEXTS_TABLES].some(has) });
  }
  if (has("tables_closed")) return refuse("closed", 410);
  if (fields.eraseTexts === true) {
    storage.transactionSync(() => {
      for (const table of TEXTS_TABLES) sql.exec(`DROP TABLE IF EXISTS ${table}`);
      if (has("index_state")) sql.exec("DELETE FROM index_state WHERE key >= 'texts_' AND key < 'texts`'");
    });
    return Response.json({ ok: true, empty: !TEXTS_TABLES.some(has) });
  }
  const statements = Array.isArray(fields.statements) ? fields.statements : [];
  let rows = [];
  try {
    storage.transactionSync(() => {
      for (const { sql: text, params } of statements) rows = rowsOf(sql.exec(text, ...(params ?? [])));
    });
  } catch (error) {
    return refuse(String(error?.message ?? error).slice(0, 200), 500);
  }
  if (rows.length > MOST_ROWS) return refuse("too_many_rows", 500);
  return Response.json({ ok: true, rows: fields.rows === true ? rows : [] });
}
