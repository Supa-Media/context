// A listing with a `depth` (src/workspaceStore/manifest.js) reads about as many rows as it returns, not everything
// under the folder (src/workspaceStore/levelRows.js), and answers exactly as the whole read did. Fake values only.
//
// Sabotage, each confirmed to fail a case here: read the whole subtree again, never jump, jump to just past the last
// row instead of past the subfolder, never grow a page, grow it only over kept files, never start small again, catch the
// kept list up once per jump, step past a front note in the kept list, look for a subfolder's end too far, start after the jump instead of at it, leave out the front notes of a subfolder
// jumped over, drop the `sees` check, or skip the read for a folder the reader may not see.
import { test } from "node:test";
import assert from "node:assert/strict";

import { compareKeys } from "../src/tree/served.js";
import { effectiveVisibility } from "../src/privacy/engine.js";
import { folderVisibleAtScope } from "../src/workspaceStore/listing.js";
import { folderAt } from "../src/workspaceStore/levelRows.js";
import { manifestPage, withinDepth } from "../src/workspaceStore/manifest.js";
import { FILE_SHAPES, workspaceRows } from "../src/workspaceStore/rows.js";
import { judgeFor } from "../src/workspaceStore/serve.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

/** Rows over a new database; `take()` says how many reads ran since it was last called, and the rows they handed back. */
function world(paths, rules) {
  const db = new DatabaseSync(":memory:");
  let read = 0;
  let queries = 0;
  const rows = workspaceRows({
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (!/^\s*SELECT/i.test(query)) {
        statement.run(...binds);
        return { toArray: () => [] };
      }
      const found = statement.all(...binds);
      read += found.length;
      queries += 1;
      return { toArray: () => found };
    },
  });
  const put = paths.map((path, n) => ({ id: `r${n}`, noteId: `n${n}`, path, kind: "file", etag: `e${n}`, size: n, uploaded: n + 1, at: 1 }));
  db.exec("BEGIN");
  for (let at = 0; at < put.length; at += 1000) rows.put(put.slice(at, at + 1000));
  db.exec("COMMIT");
  rows.putRules({ etag: "m", accessVersion: 1, folders: [], notes: [], ...rules }, "member");
  const take = () => {
    const was = { read, queries };
    read = 0;
    queries = 0;
    return was;
  };
  take();
  return { rows, take };
}

/** The listing as it was before: every row under the folder read, then the deep ones dropped. */
function wholeRead(rows, fields, judge) {
  const { folder, depth, only, cursor = null, limit = 10_000 } = fields;
  const prefix = folder === "" ? "" : `${folder}/`;
  if (folder !== "" && !folderVisibleAtScope(folder, judge.clearance, judge.parsed.rules, judge.parsed.overrides)) return { served: true, entries: [], cursor: null };
  const visible = rows
    .filesUnder(prefix, null, null, FILE_SHAPES.LISTED)
    .filter((row) => cursor === null || compareKeys(row.path, cursor) > 0)
    .filter((row) => withinDepth(row.path.slice(prefix.length), depth) || (only === "abouts" && row.path.endsWith("/about.md")))
    .filter((row) => judge.sees(row))
    .sort((a, b) => compareKeys(a.path, b.path));
  const entries = visible.slice(0, limit).map(({ path, etag, size, uploaded, noteId }) => ({ path, etag, size, updatedAt: uploaded, noteId }));
  return { served: true, entries, cursor: visible.length > limit ? entries.at(-1).path : null };
}

/** Made-up numbers that are the same on every run. */
function numbers(seed) {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % below;
  };
}

test("random trees: a listing with a depth answers as the whole read did, for every reader, folder and page, kept in memory or not", { skip }, () => {
  // Names that sort around "/" and "0", in two scripts, and the front notes themselves, also as folder names.
  const names = ["a", "a0", "a-b", "a.md", "0", "Z", "é", "😀", ".dot", "about.md", "README.md", "index.md", "overview.md", "zz.md"];
  const visibilities = ["team", "private", "@g"];
  let entries = 0;
  let paged = 0;
  for (let round = 0; round < 60; round += 1) {
    const pick = numbers(round + 1);
    const paths = new Set();
    for (let n = 0; n < 20 + pick(400); n += 1) {
      const deep = 1 + pick(6);
      paths.add(Array.from({ length: deep }, () => names[pick(names.length)]).join("/"));
    }
    // One subfolder with far more in it than a page, wherever it lands.
    const big = [...paths][pick(paths.size)];
    for (let n = 0; n < pick(300); n += 1) paths.add(`${big}/k/${n % 5}/${n}.md`);
    const all = [...paths];
    const parents = all.map((path) => path.split("/").slice(0, 1 + pick(3)).join("/"));
    const rules = {
      folders: [{ prefix: "a", visibility: "team" }, ...Array.from({ length: 6 }, () => ({ prefix: parents[pick(parents.length)], visibility: visibilities[pick(3)] }))],
      notes: Array.from({ length: 6 }, () => ({ path: all[pick(all.length)], visibility: visibilities[pick(3)] })),
    };
    const { rows } = world(all, rules);
    // Every other round lists from the list kept in memory (`heldFiles.js`), read by a whole listing, then changed.
    if (round % 2 === 1) {
      rows.filesUnder("", null, null, FILE_SHAPES.LISTED);
      const saved = Array.from({ length: 5 }, (_, n) => ({ id: `s${n}`, noteId: `s${n}`, path: `${parents[pick(parents.length)]}/${names[pick(names.length)]}/s${n}.md`, kind: "file", etag: "s", size: n, uploaded: n + 1, at: 2 }));
      rows.put(saved);
      rows.remove([`r${pick(all.length)}`], 2);
    }
    for (const reader of [{ scope: "private" }, { scope: "team" }, { scope: "team", groups: ["@g"] }]) {
      const judge = judgeFor(rows, reader);
      for (const folder of ["", "a", big, `${big}/k`, "none", ...parents.slice(0, 4)]) {
        for (const depth of [1, 2, 3]) {
          for (const only of [undefined, "abouts"]) {
            const limit = 1 + pick(40);
            let cursor;
            for (let page = 0; page < 4; page += 1) {
              const fields = { folder, depth, limit, ...(only ? { only } : {}), ...(cursor ? { cursor } : {}) };
              const now = manifestPage(rows, fields, judge);
              assert.deepEqual(now, wholeRead(rows, fields, judge), JSON.stringify({ round, reader, fields }));
              for (const { path } of now.entries) assert.ok(judge.sees({ path }), `${path} is ${effectiveVisibility(path, judge.parsed.rules, judge.parsed.overrides)}`);
              entries += now.entries.length;
              if (now.cursor === null) break;
              cursor = now.cursor;
              paged += 1;
            }
          }
        }
      }
    }
  }
  // The comparison is worth nothing over empty answers.
  assert.ok(entries > 10_000, `${entries} entries compared`);
  assert.ok(paged > 500, `${paged} pages followed`);
});

const TEAM = { folders: [{ prefix: "bots", visibility: "team" }, { prefix: "held", visibility: "private" }], notes: [] };

/** 4 owners of 10 bots, each with its card and 150 deep notes: 6,040 rows. */
const botNotes = (root) =>
  Array.from({ length: 40 }, (_, n) => `${root}/o${n % 4}/b${n}`).flatMap((bot) => [`${bot}/about.md`, ...Array.from({ length: 150 }, (_, k) => `${bot}/runs/${k % 7}/${k}.md`)]);

test("a shallow listing of a deep folder reads about what it returns, not the subtree", { skip }, () => {
  const { rows, take } = world(botNotes("bots"), TEAM);
  const judge = judgeFor(rows, { scope: "team" });
  take();
  const cards = manifestPage(rows, { folder: "bots", depth: 3 }, judge);
  const { read } = take();
  assert.equal(cards.entries.length, 40);
  assert.ok(read < 40 * 12, `${read} rows read for 40 entries, of 6,040 under the folder`);

  // One level: four owners, no file of their own, and nothing at the root.
  assert.equal(manifestPage(rows, { folder: "bots", depth: 1 }, judge).entries.length, 0);
  assert.ok(take().read < 100);
  assert.equal(manifestPage(rows, { folder: "", depth: 1 }, judge).entries.length, 0);
  assert.ok(take().read < 30);

  const abouts = manifestPage(rows, { folder: "bots", depth: 1, only: "abouts" }, judge);
  assert.equal(abouts.entries.length, 40);
  assert.ok(take().read < 40 * 12);
});

test("a folder that is nearly all kept is read in a few pages, each row once", { skip }, () => {
  const { rows, take } = world(Array.from({ length: 5_000 }, (_, n) => `bots/n${n}.md`), TEAM);
  assert.equal(manifestPage(rows, { folder: "bots", depth: 1 }, judgeFor(rows, { scope: "team" })).entries.length, 5_000);
  const { read, queries } = take();
  assert.ok(read < 5_010, `${read} rows read for 5,000 entries`);
  assert.ok(queries < 20, `${queries} queries for 5,000 entries`);
});

test("many small subfolders are read in bigger pages, not one query each, and a big one among them is still jumped", { skip }, () => {
  const small = Array.from({ length: 1_000 }, (_, n) => `bots/s${n}`).flatMap((folder) => [`${folder}/about.md`, ...Array.from({ length: 4 }, (_, k) => `${folder}/${k}.md`)]);
  const { rows, take } = world(small, TEAM);
  assert.equal(manifestPage(rows, { folder: "bots", depth: 1 }, judgeFor(rows, { scope: "team" })).entries.length, 1_000);
  const { read, queries } = take();
  assert.ok(queries < 30, `${queries} queries for 1,000 subfolders`);
  assert.ok(read < 5_000 * 1.1, `${read} rows read of 5,000`);

  const mixed = world([...small, ...["bots/a", "bots/s500a", "bots/t"].flatMap((folder) => Array.from({ length: 4_000 }, (_, n) => `${folder}/${n}.md`))], TEAM);
  assert.equal(manifestPage(mixed.rows, { folder: "bots", depth: 1 }, judgeFor(mixed.rows, { scope: "team" })).entries.length, 1_000);
  const after = mixed.take();
  assert.ok(after.read < 10_000, `${after.read} rows read of 17,000`);
  assert.ok(after.queries < 60, `${after.queries} queries`);
});

test("from the list kept in memory, a listing asks once what changed, however many subfolders it steps over", { skip }, () => {
  const { rows, take } = world(botNotes("bots"), TEAM);
  rows.filesUnder("", null, null, FILE_SHAPES.LISTED);
  const judge = judgeFor(rows, { scope: "team" });
  take();
  assert.equal(manifestPage(rows, { folder: "bots", depth: 3 }, judge).entries.length, 40);
  assert.deepEqual(take(), { read: 1, queries: 1 });
  rows.put([{ id: "new", noteId: "new", path: "bots/o0/new/about.md", kind: "file", etag: "e", size: 1, uploaded: 1, at: 2 }]);
  take();
  assert.equal(manifestPage(rows, { folder: "bots", depth: 3 }, judge).entries.length, 41);
  assert.ok(take().queries <= 2, "the change, and the row it names");
});

test("a folder the reader may not see answers as an empty one and reads what it would for one who may", { skip }, () => {
  const { rows, take } = world(botNotes("held"), TEAM);
  const reads = (reader, entries) => {
    const judge = judgeFor(rows, reader);
    take();
    assert.equal(manifestPage(rows, { folder: "held", depth: 3 }, judge).entries.length, entries);
    return take();
  };
  assert.deepEqual(reads({ scope: "team" }, 0), reads({ scope: "private" }, 40));
  rows.filesUnder("", null, null, FILE_SHAPES.LISTED);
  assert.deepEqual(reads({ scope: "team" }, 0), reads({ scope: "private" }, 40), "from the kept list");
});

test("the subfolder a page ends in, at each depth", () => {
  assert.equal(folderAt("a/b/c/d.md", "", 1), "a/");
  assert.equal(folderAt("a/b/c/d.md", "a/", 1), "a/b/");
  assert.equal(folderAt("a/b/c/d.md", "a/", 2), "a/b/c/");
  assert.equal(folderAt("a/b/c/d.md", "a/", 3), null);
  assert.equal(folderAt("a.md", "", 1), null);
});
