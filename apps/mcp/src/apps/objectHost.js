/**
 * What an app's `start` is handed inside a workspace object (`objectApps.js`), in place of the object itself: readers of
 * its notes, their places and their facts, the bots and people here, and the database (`objectDb.js`). Nothing in it
 * writes a note, moves one or says who can open it. The object's own part of it comes from `workspaceStore.js`:
 * `env`, `together(work)` (one transaction: all of `work` lands or none), `arm(kind)`, `bots()`, `inbox()`, `managed(bot)`, `cardOf(bot)`, `orgCore()`, `sees(handle, path)`, `tell(message)`.
 */

import { areaOfMailNote } from "../workspaceStore/botMail.js";
import { handleReader } from "../workspaceStore/commentReach.js";
import { movable, notFree, runnerStatus, workTasksNow, workWakeOn } from "../workspaceStore/workWake.js";
import { appDb } from "./objectDb.js";
import { objectPeople } from "./objectPeople.js";
import { sheetCatalog } from "./sheetCatalog.js";

/** `(noteId) => text | null` over the object's bodies. */
export const noteTextIn = (objects) => (noteId) => {
  const body = objects.get(`notes/${noteId}.md`)?.body;
  return body ? new TextDecoder().decode(body) : null;
};

export function appHost(id, store, given) {
  const { sql, rows, objects, facts } = store;
  // The object's own readers, and what this app itself answers there (`objectFacts.js`).
  const named = ["props", "jobs", ...(facts?.answersOf?.(id) ?? [])];
  const db = appDb(sql);
  const areasRoot = () => store.areasRootNow?.() ?? null;
  return Object.freeze({
    ...given,
    db,
    rows: Object.freeze({
      byNoteId: (noteId) => rows.byNoteId(noteId),
      byPath: (path) => rows.byPath?.(path),
      filesUnder: (...asked) => rows.filesUnder(...asked),
    }),
    facts: Object.freeze(Object.fromEntries(named.map((name) => [name, (...asked) => facts[name](...asked)]))),
    /** A note's text as it is kept now, or null for no such note. */
    noteText: noteTextIn(objects),
    /** The rows of a CSV file this app declared, across every folder, and the files with rows left out (`sheetIndex.js`). */
    sheetRows: (sheet, asked, sees) => store.sheets.rows(id, sheet, asked, sees),
    /** Of its files by ID, those kept whole, with their version: for files whose place and readers the app judged itself. */
    sheetsWhole: (sheet, noteIds, withRows) => store.sheets.whole(id, sheet, noteIds, withRows),
    sheetFlags: (sheet, sees) => store.sheets.flagged(id, sheet, sees),
    sheetColumns: (sheet) => sheetCatalog.all.find((each) => each.key === `${id}/${sheet}`)?.sheet.columns.map((column) => column.name) ?? [],
    // Until a check-in asks for every app's files itself, an app with a sweep of its own passes them on.
    sheetsBehind: (sees) => store.sheets.stale(sees),
    sheetRead: (file) => store.sheets.saved(file),
    areasRoot,
    // A note's front matter, and who a name reaches here (`objectPeople.js`).
    ...objectPeople({ facts, rows, bots: given.bots, areasRoot, seatActor: db.seatActor }),
    /** Whether the note at `path` holds mail. */
    isMail: (path) => areaOfMailNote(path) !== null,
    /** `(path) => true | false | null`: what `@person` may open, for one pass over a list. */
    readerFor: (person) => (store.commentPings ? handleReader(store, store.commentPings, person) : () => true),
    /** Starts `bot` now, where it runs here. */
    soon: (bot) => store.workWake?.soon(bot),
    recentBots: () => store.workWake?.bots() ?? [],
    onTex: (bot) => store.texBatch?.onTex(given.cardOf(bot)) === true,
    runnerStatus: (bot) => runnerStatus(store, given.env, bot),
    /** `bot`'s whole work list as its next run would read it. */
    workOf: (bot, card, at) => workTasksNow(store, bot, card, at),
    /** Whether a row of that list is one its bot can move by itself now, and why the runner's answer says a bot can't start (null: it can). */
    movable,
    notFree,
    /** Whether bots with work left are started here at all. */
    startsBots: () => workWakeOn(given.env),
  });
}
