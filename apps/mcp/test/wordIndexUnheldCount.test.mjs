// The word index logs, once, how many of its entries no row holds (src/workspaceStore/searchIndex.js `logUnheld`).
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceSearch } from "../src/workspaceStore/searchIndex.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

test("a caught-up build logs the entries no row holds as a number, once", { skip }, async (t) => {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      const rows = /^\s*SELECT/i.test(query) ? statement.all(...binds) : (statement.run(...binds), []);
      return { toArray: () => rows };
    },
  };
  const objects = texObjects(sql, { now: () => 1_000 });
  const rows = workspaceRows(sql);
  const id = (n) => `0199a000-0000-7000-8000-00000000000${n}`;
  for (const n of [1, 2]) {
    await objects.put(`notes/${id(n)}.md`, `# Plan ${n}\n\nlantern\n`);
    rows.put([{ id: `r${n}`, noteId: id(n), path: `plans/${n}.md`, kind: "file", storageKey: `notes/${id(n)}.md`, at: 1_000 + n }]);
  }
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(JSON.parse(line)));
  const build = (budget) => workspaceSearch(sql, { rows, objects }).catchUp(budget);

  assert.equal(build(), null);
  rows.putRules({ etag: "m1", accessVersion: 1, folders: [], notes: [] });
  assert.equal(build({ rows: 1, bytes: 1_000_000 }), 1);
  assert.deepEqual(lines, [], "not before the index is caught up");

  db.exec("DELETE FROM ws_search_held WHERE path = 'plans/1.md' OR path = 'plans/2.md'");
  assert.equal(build(), 0);
  assert.deepEqual(lines, [{ event: "word_index_unheld", entries: 1 }]);
  assert.equal(build(), 0);
  assert.equal(lines.length, 1);
});
