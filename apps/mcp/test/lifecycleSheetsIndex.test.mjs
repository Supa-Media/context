// The lifecycle sheets a check-in's sweep looks for come from their own index (`src/workspaceStore/rows.js`
// `SHEETS_INDEX`), not from every file's path (SUPA-474: about 24,000 rows a sweep in a big workspace), and are the same
// sheets the walk of every path found. Fake values only.
//
// Sabotage, confirmed: `substr(path, -13)` without `lower` in the index and both queries loses "Lifecycle.CSV" and fails
// the first test; `lifecycleAsks.js` without `INDEXED BY ws_rows_sheets` walks the live files and fails the second.
import test from "node:test";
import assert from "node:assert/strict";
import { objectPeople } from "../src/apps/objectPeople.js";
import { isEncryptedNote } from "../src/encryption/format.js";
import { appDb } from "../src/apps/objectDb.js";
import { lifecycleAsksWatch } from "../src/projects/objectRules.js";
import { projectSheets } from "../src/projects/objectRules.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const PATHS = ["lifecycle.csv", "projects/lifecycle.csv", "projects/a/lifecycle.csv", "projects/b/Lifecycle.CSV", "projects/c.lifecycle.csv", "projects/d/notlifecycle.csv", "projects/e/lifecycle.csv.md", "projects/f/about.md", "projects/g/other.csv"];

function world() {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.put(PATHS.map((path, n) => ({ id: `r${n}`, path, noteId: `n${n}`, kind: "file", etag: `e${n}`, at: n + 1 })));
  rows.put([{ id: "gone", path: "projects/z/lifecycle.csv", noteId: "nz", kind: "file", etag: "ez", at: 50 }]);
  sql.exec("UPDATE ws_rows SET gone = 1 WHERE id = 'gone'");
  const asked = [];
  const seen = { exec: (query, ...binds) => (asked.push(query), sql.exec(query, ...binds)) };
  const facts = { props: () => ({ props: [] }) };
  const asks = lifecycleAsksWatch(appDb(seen), { rows, ...objectPeople({ facts, rows }), inbox: () => null, bots: () => null, areasRoot: () => "areas", projectsRoot: () => "projects" });
  return { sql, asked, asks, sheets: projectSheets({ isSealed: isEncryptedNote, db: appDb(seen) }) };
}
const every = (sql, more) => sql.exec(`SELECT path FROM ws_rows WHERE gone = 0 AND kind = 'file' AND (path LIKE '%/lifecycle.csv' OR path LIKE '%.lifecycle.csv'${more}) ORDER BY path`).toArray().map(({ path }) => path);

test("the sheets' own index names the sheets a walk of every path names", { skip }, () => {
  const { sql, asks, sheets } = world();
  assert.deepEqual(sheets.stale(), every(sql, " OR path = 'lifecycle.csv'"));
  const looked = every(sql, "");
  assert.equal(looked.includes("projects/b/Lifecycle.CSV"), true);
  const found = asks.stale();
  assert.ok(found.length > 0);
  assert.deepEqual(found, found.filter((path) => looked.includes(path)));
  assert.ok(found.includes("projects/a/lifecycle.csv"));
});

test("neither sweep walks the paths of every file", { skip }, () => {
  const { sql, asked, asks, sheets } = world();
  asked.length = 0;
  asks.stale();
  sheets.stale();
  const walks = asked.filter((query) => /FROM ws_rows\b/.test(query) && /lifecycle\.csv/.test(query));
  assert.equal(walks.length, 2);
  for (const query of walks) {
    const plan = sql.exec(`EXPLAIN QUERY PLAN ${query}`, ...Array.from(query.matchAll(/\?/g), () => 1)).toArray().map(({ detail }) => detail);
    assert.ok(plan.some((step) => step.includes("ws_rows_sheets")), plan.join("; "));
  }
});
