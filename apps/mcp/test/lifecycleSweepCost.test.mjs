// What a check-in's lifecycle sweep reads (`src/projects/object/lifecycleAsks.js` `stale`): nothing until a sheet, an
// about.md or the routing rules change, and the projects root once a sweep (2026-12-16, @supa: about 110k rows a sweep,
// named by the `stmt` meter). Fake values only.
import test from "node:test";
import assert from "node:assert/strict";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { lifecycleAsksWatch } from "../src/projects/object/lifecycleAsks.js";
import { SHEETS_INDEX } from "../src/workspaceStore/rows.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const NOW = Date.parse("2026-12-09T04:00:00.000Z");
const HEAD = "id,step,type,owner,approvers,due,state,by,at,link,approved";
const SHEET = "projects/inbox-steps/lifecycle.csv";
const sheet = (...lines) => [HEAD, ...lines].join("\n") + "\n";
const CARD = { slug: "workhorse", path: "bots/ada/workhorse/about.md", ownerFolder: "ada", props: { holder: "Workhorse" } };
const bots = { cardOfMail: (mail) => (mail === "workhorse" ? CARD : null), cardOf: (name) => (String(name).toLowerCase() === "workhorse" ? CARD : null) };

function world({ projectsRoot = () => null } = {}) {
  const { sql } = durableSqlite();
  sql.exec("CREATE TABLE ws_rows (id TEXT, note_id TEXT, path TEXT, kind TEXT, etag TEXT, gone INTEGER NOT NULL DEFAULT 0)");
  sql.exec(SHEETS_INDEX);
  const rows = {
    byPath: (path) => {
      const row = sql.exec("SELECT note_id, etag FROM ws_rows WHERE path = ? AND gone = 0", path).toArray()[0];
      return row ? { noteId: row.note_id, path, etag: row.etag } : null;
    },
    byNoteId: (id) => {
      const row = sql.exec("SELECT path FROM ws_rows WHERE note_id = ? AND gone = 0", id).toArray()[0];
      return row ? { path: row.path } : null;
    },
    filesUnder: () => [],
  };
  const facts = { props: () => ({ props: [] }) };
  const inbox = botInbox(sql, { rows, now: () => NOW });
  const flag = { pinned: false };
  const watch = lifecycleAsksWatch(appDb(sql), { rows, ...objectPeople({ facts, rows, bots: () => bots, areasRoot: () => "areas" }), inbox: () => inbox, bots: () => bots, areasRoot: () => "areas", projectsRoot, pinned: () => flag.pinned, now: () => NOW });
  const save = (text) => {
    if (rows.byPath(SHEET) === null) sql.exec("INSERT INTO ws_rows (id, note_id, path, kind, etag) VALUES ('r1', 'n1', ?, 'file', 'e1')", SHEET);
    return watch.saved({ path: SHEET, text });
  };
  return { sql, watch, save, flag };
}

// Sabotage: call `roots()` inside the loop in `stale` again → asked once per sheet, not once.
test("a stale sweep finds the projects root once, however many sheets it looks at", { skip }, () => {
  let asked = 0;
  const { sql, watch } = world({ projectsRoot: () => ((asked += 1), "projects") });
  for (let i = 0; i < 5; i += 1) sql.exec("INSERT INTO ws_rows (id, note_id, path, kind, etag) VALUES (?, ?, ?, 'file', 'e1')", `s${i}`, `ns${i}`, `projects/p${i}/lifecycle.csv`);
  asked = 0;
  assert.equal(watch.stale(() => true, 10).length, 5);
  assert.equal(asked, 1);
});

// Sabotage: drop the early return on `sweepDue`, never clear it, or never set it in `treeChanged` → this fails.
test("a check-in's sweep costs nothing until a sheet, an about.md or the routing rules change", { skip }, () => {
  const { sql, watch, save, flag } = world();
  const open = sheet("brief,Write the brief,blocking,Workhorse,,,active,,,,");
  save(open);
  assert.deepEqual(watch.stale(), [], "read on its save");
  let reads = 0;
  const exec = sql.exec.bind(sql);
  sql.exec = (query, ...binds) => {
    if (/FROM ws_rows INDEXED BY ws_rows_sheets/.test(query)) reads += 1;
    return exec(query, ...binds);
  };
  assert.deepEqual(watch.stale(), []);
  assert.equal(reads, 0, "nothing flagged: no sheet is looked at");
  // A save whose hand-over was lost: the row moved, and the tree change flags it.
  sql.exec("UPDATE ws_rows SET etag = 'lost' WHERE path = ?", SHEET);
  watch.treeChanged({ paths: ["projects/inbox-steps/notes.md"] });
  assert.deepEqual(watch.stale(), [], "a change to another note flags nothing");
  watch.treeChanged({ paths: [SHEET] });
  assert.deepEqual(watch.stale(), [SHEET]);
  assert.deepEqual(watch.stale(), [SHEET], "still waiting until it is read");
  watch.saved({ path: SHEET, text: open });
  assert.deepEqual(watch.stale(), []);
  reads = 0;
  assert.deepEqual(watch.stale(), []);
  assert.equal(reads, 0, "cleared once nothing waits");
  flag.pinned = true;
  assert.deepEqual(watch.stale(), [SHEET], "a routing flag flip re-reads without any tree change");
  watch.saved({ path: SHEET, text: open });
  assert.deepEqual(watch.stale(), []);
  watch.treeChanged({ paths: null });
  reads = 0;
  assert.deepEqual(watch.stale(), []);
  assert.equal(reads, 1, "everything changed flags a sweep too");
});
