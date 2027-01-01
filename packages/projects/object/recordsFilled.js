/**
 * What this app's old tables say and Context's records don't yet, copied into the records (SUPA-542): which save of each
 * lifecycle sheet was read (`sheetsRead.js`), whom it asked and since when, and what it asked people (`stepsAnswered.js`).
 * A sheet's save writes both, so there is something to copy only for a sheet not saved since the records began, or one an
 * older gateway saved after.
 *
 * Nobody is asked again for it: the next save finds in the records whom the table says was asked. Where a record and the
 * table differ, an older gateway wrote the table alone, so its asks are taken and the sheet is read again, as
 * `sheetsRead.js` `agreed` has it.
 */

import { PROJECT_META, addNoteColumns } from "./lifecycleAskSchema.js";
import { LIFECYCLE_THREAD } from "./ownSteps.js";
import { keepRead, readHere } from "./sheetsRead.js";
import { keepRequests, lastAsks, lastRequests, saidOf } from "./stepsAnswered.js";

const all = (cursor) => cursor.toArray();

/** What a sheet asked at its last save, kept for its next one; `asks` as the table has them. */
export const keepAsked = (db, noteId, asks) =>
  db.lastAsked().keep(noteId, LIFECYCLE_THREAD, asks.map((ask) => ({ thread: `${LIFECYCLE_THREAD}${ask.step}`, bot: ask.bot, since: Number(ask.since), said: saidOf(ask) })));

/** Each step's name as its save kept it, else as far as the table's words tell it. */
export function carryRequests(db, noteId, tabled) {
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
 * Copies what the records lack. Call it inside one transaction (`filledOnce`), so a statement that fails leaves them as
 * they were. Totals only: `sheets` the tables know; `read`, `asked` and `people` the sheets whose record of each was
 * written; `left` the sheets whose records still name others than the table, none when the copy worked.
 */
export function fillRecords(db) {
  const count = { sheets: 0, read: 0, asked: 0, people: 0, left: 0 };
  if (!db.has("ws_lifecycle_files") || !db.has("ws_lifecycle_asks")) return count;
  addNoteColumns(db);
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

const FILLED = "records_filled_1";

/**
 * The copy, once in the life of a workspace, as its object wakes. Never fails the wake: one that failed is tried again at
 * the next, and until then the tables go on answering for what the records lack.
 * @param {{db: any, together: (work: () => any) => any}} deps `together`: one transaction.
 */
export function filledOnce({ db, together }) {
  if (!db.has("ws_lifecycle_files")) return;
  try {
    // Made outside the transaction, or one rolled back would leave them remembered as made.
    db.lastAsked();
    db.lastRead();
    db.exec(PROJECT_META);
    if (all(db.exec("SELECT 1 AS hit FROM ws_project_meta WHERE k = ?", FILLED)).length > 0) return;
    const count = together(() => {
      const found = fillRecords(db);
      db.exec("INSERT INTO ws_project_meta (k, v) VALUES (?, ?)", FILLED, JSON.stringify(found));
      return found;
    });
    console.log(JSON.stringify({ event: "lifecycle_records_filled", ...count }));
  } catch (error) {
    console.log(JSON.stringify({ event: "lifecycle_records_failed", error: String(error?.name ?? "Error") }));
  }
}
