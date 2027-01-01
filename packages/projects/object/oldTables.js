/**
 * The five tables Projects kept lifecycle steps in before it read them from the row index (SUPA-542), and their end: as a
 * workspace's object wakes, what they say and Context's records don't yet is copied into the records, and they are
 * dropped, both or neither. The records are which save of each lifecycle sheet was read (`sheetsRead.js`), whom it asked and
 * since when, and what it asked people (`stepsAnswered.js`).
 *
 * A workspace may sleep for months, or be somebody's own server, and wake on tables of any older version. Nobody is asked
 * again for it: the next save finds in the records whom the table says was asked. Where a record and the table differ, an
 * older gateway wrote the table alone, so its asks are taken and the sheet is read again.
 *
 * A gateway from before this one that runs here again makes the tables anew, empty, and they go the same way.
 */

import { keepRead, readHere } from "./sheetsRead.js";
import { keepAsked, keepRequests, lastAsks, lastRequests } from "./stepsAnswered.js";

const TABLES = ["ws_lifecycle_files", "ws_lifecycle_asks", "ws_lifecycle_unknown", "ws_step_requests", "ws_project_sheets"];
/** One that failed is tried again at a check-in, this often at most. */
const AGAIN_MS = 60_000;
/** And then half as often each time, to this, as a try reads and writes every sheet's asks. */
const REST_MS = 60 * 60_000;
/** Columns later versions added: `[table, column, its definition]`. A `state` never kept stays null, unknown to the next save, which would otherwise take it for a change and ask again. */
const ADDED = [
  ...["owner TEXT NOT NULL DEFAULT ''", "state TEXT", "step_assigned INTEGER NOT NULL DEFAULT 0", "expects TEXT"].map((column) => ["ws_lifecycle_asks", column]),
  ["ws_lifecycle_files", "mode TEXT NOT NULL DEFAULT ''"],
];
const all = (cursor) => cursor.toArray();

function addColumns(db) {
  for (const [table, column] of ADDED) {
    const have = all(db.exec("SELECT name FROM pragma_table_info(?)", table)).map(({ name }) => name);
    if (have.length > 0 && !have.includes(column.split(" ")[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
  }
}

/** Each step's name as its save kept it, else as far as the table's words tell it. */
function carryRequests(db, noteId, tabled) {
  const named = lastRequests(db, noteId);
  keepRequests(db, noteId, tabled.map((each) => ({ ...each, topic: named.find((had) => had.thread === each.thread && had.person === each.person)?.topic ?? String(each.topic).split(" — ")[0].slice(0, 120) })));
}

/** By note, `table`'s rows; none where there is no such table. */
function byNote(db, table, columns) {
  const found = new Map();
  if (!db.has(table)) return found;
  // full-scan-ok: a few rows a lifecycle sheet, once in the life of a workspace.
  for (const row of all(db.exec(`SELECT ${columns} FROM ${table}`))) found.set(row.note_id, [...(found.get(row.note_id) ?? []), row]);
  return found;
}

/** Whether two lists name the same steps and askers. */
function alike(list, other, who) {
  const keys = new Set(other.map((each) => `${each.step ?? each.thread}\u0000${each[who]}`));
  return list.length === other.length && list.every((each) => keys.has(`${each.step ?? each.thread}\u0000${each[who]}`));
}

/**
 * Copies what the records lack. Totals only: `sheets` the tables know; `read`, `asked` and `people` the sheets whose record of each was
 * written; `left` the sheets whose records still name others than the table, none when the copy worked.
 */
function fillRecords(db) {
  const count = { sheets: 0, read: 0, asked: 0, people: 0, left: 0 };
  addColumns(db);
  const files = byNote(db, "ws_lifecycle_files", "note_id, etag, mode");
  const asks = byNote(db, "ws_lifecycle_asks", "*");
  const people = byNote(db, "ws_step_requests", "note_id, thread, person, topic, expects");
  for (const noteId of new Set([...files.keys(), ...asks.keys(), ...people.keys()])) {
    count.sheets += 1;
    const there = files.get(noteId)?.[0];
    const here = readHere(db, noteId);
    const differs = there !== undefined && here !== undefined && (here.etag !== there.etag || here.mode !== there.mode);
    // A record of no save is no newer than the table either, whoever it names.
    const older = there !== undefined && (here === undefined || differs);
    if (older) {
      keepRead(db, noteId, differs ? { etag: null, mode: "" } : there);
      count.read += 1;
    }
    const asked = asks.get(noteId) ?? [];
    const last = lastAsks(db, noteId);
    if (older || last.some(({ brief }) => brief) || !alike(asked, last, "bot")) {
      keepAsked(db, noteId, asked);
      count.asked += 1;
    }
    const requests = people.get(noteId) ?? [];
    if (older || !alike(requests, lastRequests(db, noteId), "person")) {
      carryRequests(db, noteId, requests);
      count.people += 1;
    }
    if ((there !== undefined && readHere(db, noteId) === undefined) || !alike(asked, lastAsks(db, noteId), "bot") || !alike(requests, lastRequests(db, noteId), "person")) count.left += 1;
  }
  return count;
}

/**
 * Drops the tables now, if there are any. Never fails the wake. `{gone, again}`: whether they are gone, and another try,
 * for a check-in, never inside somebody's transaction. While they are not gone, the copy having failed, no sheet is handed
 * over or swept (`lifecycleAsks.js` `enabled`), or a save would find in the records nobody asked, and ask them all again;
 * and a sheet whose asks aren't in the records is told as asking nobody.
 * @param {{db: any, together: (work: () => any) => any, now?: () => number}} deps `together`: one transaction.
 */
export function oldTables({ db, together, now = Date.now }) {
  const there = () => TABLES.filter((table) => db.has(table));
  let gone = false;
  let notBefore = 0;
  let wait = AGAIN_MS;
  function drop() {
    notBefore = now() + wait;
    wait = Math.min(wait * 2, REST_MS);
    try {
      // The records' own tables are made here, at every wake, old tables or none: made first inside a transaction that
      // is rolled back, they would be remembered as made and not be there.
      db.lastAsked();
      db.lastRead();
      if (there().length > 0) {
        const count = together(() => {
          const filled = fillRecords(db);
          if (filled.left > 0) throw Object.assign(new RangeError("left"), { left: filled.left });
          for (const table of there()) db.exec(`DROP TABLE ${table}`);
          return filled;
        });
        console.log(JSON.stringify({ event: "lifecycle_tables_dropped", ...count }));
      }
      gone = true;
    } catch (error) {
      console.log(JSON.stringify({ event: "lifecycle_tables_kept", error: String(error?.name ?? "Error"), left: error?.left ?? null }));
    }
  }
  drop();
  return {
    gone: () => gone,
    again() {
      if (!gone && now() >= notBefore) drop();
    },
  };
}
