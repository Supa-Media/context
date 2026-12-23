// What every call on a workspace object costs before it answers (SUPA-292, 2026-12-23): the held rules are parsed once
// while their stored text stands, and a walk of the files under a folder reads the columns it needs from the live
// files' own index.
//
// Sabotage: answer `rules()` from memory without comparing the stored text and "a rule changed under the memory"
// fails; drop `WHERE gone = 0` from a walk, or a column from `LISTED`, and "every shape walks the same live files" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { FILE_SHAPES, workspaceRows } from "../src/workspaceStore/rows.js";
import { parsedRules } from "../src/workspaceStore/parsedRules.js";
import { judgeFor } from "../src/workspaceStore/serve.js";

const { DatabaseSync } = await import("node:sqlite").catch(() => ({ DatabaseSync: null }));
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function fresh() {
  const db = new DatabaseSync(":memory:");
  const asked = [];
  const sql = {
    exec(query, ...binds) {
      asked.push([query, binds]);
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  return { db, asked, rows: workspaceRows(sql) };
}

const rulesAt = (accessVersion, visibility) => ({ accessVersion, folders: [{ prefix: "areas", visibility: "team" }], notes: [{ path: "areas/Pay.md", visibility }] });
const file = (path, extra = {}) => ({ id: `r-${path}`, noteId: `n-${path}`, path, kind: "file", etag: "e1", size: 3, uploaded: 5, at: 1, ...extra });

test("rules are parsed once while their stored text stands", { skip }, () => {
  const { rows } = fresh();
  rows.putRules(rulesAt(1, "team"));
  assert.equal(rows.rules(), rows.rules());
  assert.equal(parsedRules(rows.rules()), parsedRules(rows.rules()));
  rows.putRules({ ...rulesAt(1, "private") }, "guest");
  assert.notEqual(rows.rules("guest"), rows.rules("member"), "the two audiences are kept apart");
  assert.equal(rows.rules("guest").notes[0].visibility, "private");
});

test("a rule changed under the memory, or rolled back, is the one judged by", { skip }, () => {
  const { db, rows } = fresh();
  const sees = () => judgeFor(rows, { scope: "team" }).sees({ path: "areas/pay.md" });
  rows.putRules(rulesAt(1, "team"));
  assert.equal(sees(), true);
  db.exec("BEGIN");
  rows.putRules(rulesAt(2, "private"));
  assert.equal(sees(), false, "a narrowing holds at once, and folded");
  db.exec("ROLLBACK");
  assert.equal(sees(), true);
  db.prepare("UPDATE ws_meta SET value = ? WHERE name = 'rules:member'").run(JSON.stringify(rulesAt(3, "private")));
  assert.equal(sees(), false, "whoever wrote it");
  db.exec("DELETE FROM ws_meta WHERE name = 'rules:member'");
  assert.equal(sees(), false, "no rules held: nothing is seen");
});

test("every shape walks the same live files, with what it says it carries", { skip }, () => {
  const { db, asked, rows } = fresh();
  const paths = ["areas/b/about.md", "areas/a/about.md", "areas/a/note.md", "areas/about.md", "areasx/about.md", "areas/a/notabout.md"];
  rows.put([...paths, "areas/gone/about.md"].map((path) => file(path)));
  rows.put([{ id: "f", path: "areas/about.md/about.md", kind: "folder", at: 1 }]);
  rows.remove(["r-areas/gone/about.md"], 2);
  const under = (shape) => rows.filesUnder("areas/", null, null, shape);
  const whole = under();
  assert.deepEqual(whole.map((row) => row.path), paths.filter((path) => path.startsWith("areas/")).sort());
  assert.deepEqual(under(FILE_SHAPES.LISTED), whole.map(({ path, noteId, storageKey, etag, size, uploaded }) => ({ path, noteId, storageKey, etag, size, uploaded })));
  assert.deepEqual(under(FILE_SHAPES.PATHS).map((row) => row.path), whole.map((row) => row.path));
  assert.deepEqual(under(FILE_SHAPES.ABOUTS).map((row) => row.path), ["areas/a/about.md", "areas/about.md", "areas/b/about.md"]);
  const planOf = ([query, binds]) => db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...binds).map((step) => step.detail).join(" ");
  assert.match(planOf(asked.at(-1)), /^SEARCH ws_rows USING COVERING INDEX ws_rows_abouts/);
  assert.match(planOf(asked.at(-2)), /^SEARCH ws_rows USING COVERING INDEX ws_rows_live_files /);
});
