// What searches of a large folder keep in memory (SUPA-203): 25 at once, over 15,000 notes, held 124 MB reading every
// note and 180 MB from the index, of the 128 MB a workspace's object may use. Now one at a time lists the whole folder,
// and the index forgets a note with no match.
//
// Sabotage record (temporary local edits, reverted, 2026-12-24):
//   `GREP_UNQUEUED_NOTES` in the first `listFor` made infinite → "25 searches at once" fails, reading every note.
//   `taken.delete` removed from the index's `read`            → "25 searches at once" fails, from the index.
//   the turn's own `listFor` left out, the first one read      → "the same pages", "a note that moves" and "notes added" fail.
//   a note read only while it is where it was listed          → "a note that moves" fails.
//   a hidden folder listed as itself                           → "a hidden folder" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { grepHere } from "../src/workspaceStore/grepHere.js";
import { workspaceGrepIndex } from "../src/workspaceStore/grepIndex.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc");

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const rules = (visibility, version = 1) => ({ etag: `m.${version}`, accessVersion: version, folders: [{ prefix: "big", visibility }, { prefix: "open", visibility: "team" }], notes: [] });

/** A workspace of `count` notes in `folder`, every one holding "needle", and every tenth "hay". */
function workspace(count, { folder = "big", visibility = "team", indexed = false } = {}) {
  const db = new DatabaseSync(":memory:");
  const statements = new Map();
  const listings = [];
  const sql = {
    exec(query, ...binds) {
      if (query.includes("INDEXED BY ws_rows_live_files")) listings.push(query);
      if (!statements.has(query)) statements.set(query, db.prepare(query));
      if (/^\s*SELECT/i.test(query)) {
        const rows = statements.get(query).all(...binds);
        return { toArray: () => rows };
      }
      statements.get(query).run(...binds);
      return { toArray: () => [] };
    },
  };
  const objects = texObjects(sql);
  const rows = workspaceRows(sql);
  rows.putRules(rules(visibility));
  const index = indexed ? workspaceGrepIndex(sql, { rows }) : null;
  db.exec("BEGIN");
  const row = (n) => ({ id: `doc-${ID(n)}`, noteId: ID(n), path: `${folder}/part-${n % 37}/a-note-with-a-name-${n}.md`, kind: "file", uploaded: 1_762_000_000_000, etag: `c2.doc-${ID(n)}.r-${ID(n)}`, size: 900, at: 10 });
  for (let n = 0; n < count; n += 500) rows.put(Array.from({ length: Math.min(500, count - n) }, (_, i) => row(n + i)));
  for (let n = 0; n < count; n += 1) objects.put(`notes/${ID(n)}.md`, `needle ${n}\n${n % 10 === 0 ? "hay\n" : ""}`);
  while (index !== null && index.catchUp({ rows: 500, bytes: 1 << 24 }) > 0);
  db.exec("COMMIT");
  return { rows, listings, store: { sql, objects, rows, ...(index ? { grepIndex: index, grepIndexServes: true } : {}) } };
}
const reader = (ws) => judgeFor(ws.rows, { scope: "team", groups: [] });
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** The most memory 25 searches held between them, in MB, measured after a collection a few times on the way. */
async function peakOf(ws, fields, bounded, every) {
  gc();
  const base = process.memoryUsage().heapUsed;
  let peak = 0;
  let turns = 0;
  const yieldTo = async () => {
    turns += 1;
    if (turns % every === 0) {
      gc();
      peak = Math.max(peak, process.memoryUsage().heapUsed - base);
    }
    await turn();
  };
  // One store between them, as in an object: the line is kept by store.
  const store = { ...ws.store, grepBounded: bounded };
  const answers = await Promise.all(Array.from({ length: 25 }, () => grepHere(store, reader(ws), fields, { yieldTo })));
  assert.ok(turns > every * 5, `measured over ${turns} turns`);
  return { mb: peak / 1e6, answers };
}

test("25 searches at once of a large folder keep a bounded part of it, and the switch turns that off", { skip }, async () => {
  // Reading every note, the list is whole before the first is read, so a page of 500 is enough. The index can't narrow
  // two letters, so it reads every note too, and what it kept grew with each.
  for (const [indexed, count, fields, read, every] of [[false, 6_000, { pattern: "needle", limit: 500 }, 500, 50], [true, 3_000, { pattern: "zq" }, 3_000, 200]]) {
    const ws = workspace(count, { indexed });
    const now = await peakOf(ws, { folder: "big", ...fields }, true, every);
    const before = await peakOf(ws, { folder: "big", ...fields }, false, every);
    for (const answer of [...now.answers, ...before.answers]) {
      assert.equal(answer.read, read);
      assert.equal(answer.indexed === true, indexed);
    }
    assert.ok(now.mb < 25, `${indexed ? "index" : "every note"}: held ${now.mb.toFixed(1)} MB`);
    assert.ok(before.mb > now.mb * 2, `${indexed ? "index" : "every note"}: ${before.mb.toFixed(1)} MB before, ${now.mb.toFixed(1)} MB now, so this measures nothing`);
  }
});

test("the same pages come back whether or not the whole list is kept", { skip }, async () => {
  const count = 2_300;
  const ws = workspace(count);
  const every = async (fields, bounded) => {
    const pages = [];
    let cursor;
    do {
      const { queueWaitMs, ...page } = await grepHere({ ...ws.store, grepBounded: bounded }, reader(ws), { ...fields, cursor }, { yieldTo: turn });
      pages.push(page);
      cursor = page.cursor ?? undefined;
    } while (cursor !== undefined);
    return pages;
  };
  for (const fields of [{ pattern: "needle", limit: 500 }, { pattern: "hay", limit: 7 }, { pattern: "zq" }, { pattern: "hay", files: "big/part-1*/**", limit: 50 }]) {
    const asked = { folder: "big", ...fields };
    const now = await every(asked, true);
    assert.deepEqual(now, await every(asked, false), JSON.stringify(asked));
    if (fields.pattern === "needle") assert.equal(now.reduce((sum, page) => sum + page.read, 0), count);
  }
});

/** One search of `big`, with `change` made once `at` notes have been read. */
async function changedMidway(ws, at, change, fields) {
  let read = 0;
  const objects = { get: (key, options) => {
    if ((read += 1) === at) change();
    return ws.store.objects.get(key, options);
  } };
  return await grepHere({ ...ws.store, objects }, reader(ws), { folder: "big", ...fields }, { yieldTo: turn });
}

test("a note that moves while a large folder is read is found once, whichever way it goes", { skip }, async () => {
  const count = 1_600;
  const path = (n) => `big/m/${String(n).padStart(4, "0")}.md`;
  const row = (n, to, at) => ({ id: `doc-${ID(n)}`, noteId: ID(n), path: to, kind: "file", uploaded: 1, etag: `c2.doc-${ID(n)}.r-${ID(n)}`, size: 9, at });
  // Read in order: note 1400 is still to come when it moves before all of them, and note 5 was read when it moves past them.
  for (const [n, to] of [[1_400, "big/a/moved.md"], [5, "big/z/moved.md"]]) {
    const ws = workspace(count);
    for (let from = 0; from < count; from += 500) ws.rows.put(Array.from({ length: Math.min(500, count - from) }, (_, i) => row(from + i, path(from + i), 11)));
    const answer = await changedMidway(ws, 30, () => ws.rows.put([row(n, to, 12)]), { pattern: `needle ${n}$`, regex: true });
    assert.equal(ws.rows.byPath(to)?.noteId, ID(n), "it moved");
    assert.equal(answer.notes.length, 1, `note ${n} is found once`);
    assert.deepEqual([answer.read, answer.total, answer.cursor], [count, count, null]);
  }
});

test("notes added while a large folder is read never make it count more read than there are", { skip }, async () => {
  const count = 1_010;
  const ws = workspace(count);
  const extra = Array.from({ length: 40 }, (_, i) => ({ id: `late-${i}`, noteId: ID(i), path: `big/z/${String(i).padStart(2, "0")}.md`, kind: "file", uploaded: 1, at: 11 }));
  const { queueWaitMs, ...answer } = await changedMidway(ws, 30, () => ws.rows.put(extra), { pattern: "zq" });
  assert.deepEqual(answer, { served: true, notes: [], total: count, before: 0, read: count, encrypted: 0, cursor: null });
});

test("a hidden folder takes the work and the wait of one that is not there, however much it holds", { skip }, async () => {
  for (const indexed of [false, true]) {
    const seen = [];
    for (const [count, folder] of [[3_000, "big"], [1, "big"], [3_000, "nowhere"]]) {
      const ws = workspace(count, { visibility: "private", indexed });
      ws.listings.length = 0;
      let turns = 0;
      const { queueWaitMs, ...answer } = await grepHere(ws.store, reader(ws), { pattern: "zq", folder }, { yieldTo: async () => { turns += 1; } });
      seen.push({ waited: queueWaitMs ?? 0, answer, turns, listings: ws.listings.length });
    }
    assert.equal(seen[0].waited, 0);
    assert.deepEqual(seen[0], seen[1], "a full hidden folder and a nearly empty one");
    assert.deepEqual(seen[0], seen[2], "a hidden folder and one that is not there");
  }
});

test("a search of a hidden folder does not wait behind searches of a large one", { skip }, async () => {
  const ws = workspace(3_000, { folder: "open" });
  ws.rows.put([{ id: "secret", noteId: ID(9_000), path: "secret/one.md", kind: "file", uploaded: 1, at: 11 }]);
  let done = 0;
  const busy = Array.from({ length: 5 }, () => grepHere(ws.store, reader(ws), { pattern: "zq", folder: "open" }, { yieldTo: turn }).then(() => { done += 1; }));
  await turn();
  for (const folder of ["secret", "nowhere"]) {
    const { queueWaitMs, total } = await grepHere(ws.store, reader(ws), { pattern: "zq", folder }, { yieldTo: turn });
    assert.deepEqual([queueWaitMs ?? 0, total, done], [0, 0, 0]);
  }
  await Promise.all(busy);
});
