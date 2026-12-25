// The live files kept in the object's memory, and who may see each, remembered (`src/workspaceStore/heldFiles.js`,
// `rememberedSees.js`): the same answers as the rows and `canSee` give, through every way either can change.
//
// Sabotage, each confirmed to fail a case here: do not compare a change's mark, drop a trigger or a column from it, let
// a moved row stay at its old place, give a read the wrong
// reason or log every listing of a tree too big to keep, leave the scope, the names or the rules out of what an answer is kept under, keep
// a tree over the limit, hand out rows that can be changed, or never trim the notes of changes.
import test from "node:test";
import assert from "node:assert/strict";

import { ACCESS_HOMES } from "../src/workspaceStore/access.js";
import { CHANGES_KEPT, HELD_FILES_SCHEMA, heldFiles } from "../src/workspaceStore/heldFiles.js";
import { manifestPage, treePage, withinDepth } from "../src/workspaceStore/manifest.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { FILE_SHAPES, workspaceRows } from "../src/workspaceStore/rows.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { compareKeys } from "../src/tree/served.js";

let durableSqlite = null;
try {
  await import("node:sqlite");
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const file = (id, path, at = 1, more = {}) => ({ id, noteId: `note-${id}`, path, kind: "file", storageKey: `notes/note-${id}.md`, etag: `e-${id}`, size: 1, uploaded: 1, at, ...more });

/** A workspace's rows, with every statement asked of them. */
function fresh() {
  const { sql: plain, transact } = durableSqlite();
  const asked = [];
  const sql = { exec: (query, ...binds) => (asked.push(query), plain.exec(query, ...binds)) };
  return { sql, plain, transact, asked, rows: workspaceRows(sql) };
}

/** The live files as the table holds them, never through the code under test. */
const stored = (sql) =>
  sql
    .exec("SELECT path, note_id, storage_key, etag, size, uploaded FROM ws_rows WHERE gone = 0 AND kind = 'file'")
    .toArray()
    .map((row) => ({ path: row.path, noteId: row.note_id, storageKey: row.storage_key, etag: row.etag, size: row.size, uploaded: row.uploaded }))
    .sort((a, b) => compareKeys(a.path, b.path) || compareKeys(String(a.noteId), String(b.noteId)));
const sorted = (files) => files.map((row) => ({ ...row })).sort((a, b) => compareKeys(a.path, b.path) || compareKeys(String(a.noteId), String(b.noteId)));
const whole = (rows) => rows.filesUnder("", null, null, FILE_SHAPES.LISTED);
const same = (world, why) => {
  const files = whole(world.rows);
  assert.deepEqual(sorted(files), stored(world.plain), why);
  assert.ok(files.every((row, index) => index === 0 || compareKeys(files[index - 1].path, row.path) <= 0), `in path order: ${why}`);
};

/** Fixed pseudo-random numbers, so a failure is the same failure again. */
function numbers(seed) {
  let at = seed;
  return (below) => {
    at = (at * 1103515245 + 12345) % 2147483648;
    return at % below;
  };
}

test("after any write, by any writer, a listing is what the rows hold", { skip }, () => {
  for (const seed of [1, 2, 3]) {
    const world = fresh();
    const { rows, sql } = world;
    const next = numbers(seed);
    const folders = ["a", "a/b", "a0", "a-b", "é", "😀", "\uffee"];
    const pathOf = () => `${folders[next(folders.length)]}/n${next(40)}.md`;
    rows.put([{ id: "f", path: "a/b", kind: "folder", at: 1 }, ...Array.from({ length: 60 }, (_, n) => file(`r${n}`, pathOf()))]);
    same(world, "at first");
    let at = 10;
    const writes = [
      () => rows.put([file(`r${next(80)}`, pathOf(), at, { etag: `p${at}` })]),
      () => rows.originate({ id: `r${next(80)}`, fields: { etag: `o${at}`, size: at } }, at),
      () => rows.originate({ id: `r${next(80)}`, fields: { path: pathOf() } }, at),
      () => rows.remove([`r${next(80)}`], at),
      () => rows.put([{ id: "f", path: ["a/b", "a/c", "é/b"][next(3)], kind: "folder", at }]),
      () => sql.exec("UPDATE ws_rows SET gone = 1 - gone WHERE id = ? AND path <> ''", `r${next(80)}`),
      () => sql.exec("DELETE FROM ws_rows WHERE id = ?", `r${next(80)}`),
      () => rows.snapshot({ epoch: `e${at}`, last: true, rows: Array.from({ length: 50 }, (_, n) => file(`r${n}`, pathOf(), at)) }),
    ];
    for (let step = 0; step < 300; step += 1, at += 1) {
      for (let burst = next(4); burst >= 0; burst -= 1) writes[next(writes.length - (next(10) ? 1 : 0))]();
      same(world, `seed ${seed}, step ${step}`);
    }
  }
});

test("every folder, page and jump answers what the rows answer", { skip }, () => {
  const { rows } = fresh();
  const paths = ["a.md", "a/1.md", "a/b/1.md", "a/b/2.md", "a/b0.md", "a0.md", "a-b/1.md", "b/é.md", "b/😀.md", "b/\uffee.md"];
  rows.put(paths.map((path, n) => file(`r${n}`, path)));
  const asks = [];
  for (const prefix of ["", "a/", "a/b/", "b/", "none/"]) {
    for (const after of [null, "a", "a/b/1.md", "a/b0", "b/z", "zz"]) {
      for (const limit of [null, 1, 3]) for (const here of [false, true]) asks.push([prefix, after, limit, FILE_SHAPES.LISTED, here]);
    }
  }
  // The first whole ask starts the list, so what the rows answer is taken before one.
  const plain = asks.filter(([prefix, , limit]) => prefix !== "" || limit !== null);
  const before = plain.map((ask) => rows.filesUnder(...ask));
  whole(rows);
  plain.forEach((ask, n) => assert.deepEqual(rows.filesUnder(...ask), before[n], JSON.stringify(ask)));
  assert.deepEqual(rows.filesUnder("", "a/b/1.md", null, FILE_SHAPES.LISTED).map((row) => row.path), ["a/b/2.md", "a/b0.md", "a0.md", "b/é.md", "b/\uffee.md", "b/😀.md"]);
});

test("a write rolled back is not listed, whatever is written after it", { skip }, () => {
  const world = fresh();
  const { rows, transact } = world;
  rows.put([file("r1", "a/one.md"), file("r2", "a/two.md")]);
  same(world, "at first");
  const rolledBack = (work) =>
    assert.throws(() =>
      transact(() => {
        work();
        whole(rows);
        throw new Error("no");
      }),
    );
  rolledBack(() => rows.originate({ id: "r1", fields: { path: "a/moved.md" } }, 5));
  same(world, "rolled back");
  rolledBack(() => rows.put([file("r3", "a/three.md", 5)]));
  // As many changes again as were rolled back: the same numbers, other marks.
  rows.originate({ id: "r2", fields: { etag: "later" } }, 6);
  same(world, "rolled back, then written again");
  // And where the list is first read inside the transaction.
  const cold = fresh();
  assert.throws(() =>
    cold.transact(() => {
      cold.rows.put([file("r9", "a/never.md")]);
      whole(cold.rows);
      throw new Error("no");
    }),
  );
  same(cold, "first read inside a transaction rolled back");
});

test("a save costs a listing a few rows, not the tree, and the notes of changes stay few", { skip }, () => {
  const world = fresh();
  const { rows, asked, plain } = world;
  rows.put(Array.from({ length: 900 }, (_, n) => file(`r${n}`, `a/n${String(n).padStart(4, "0")}.md`)));
  whole(rows);
  const treeReads = () => asked.filter((query) => query.includes("ORDER BY path") || query.includes("INDEXED BY ws_rows_live_files")).length;
  const before = treeReads();
  for (let n = 0; n < 50; n += 1) {
    rows.originate({ id: `r${n}`, fields: { etag: `s${n}` } }, 10 + n);
    whole(rows);
  }
  assert.equal(treeReads(), before, "no save read the tree again");
  const changes = () => plain.exec("SELECT COUNT(*) AS n FROM ws_file_changes").toArray()[0].n;
  const counted = changes();
  rows.put([file("r1", "a/n0001.md", 100, { etag: "s1", role: "kept" })]);
  assert.equal(changes(), counted, "a change no listing shows is not noted");
  // Far more changes than are kept, unread: the list is read again, not patched from what is left.
  for (let round = 0; round < 3; round += 1) rows.put(Array.from({ length: 500 }, (_, n) => file(`r${n}`, `b${round}/n${n}.md`, 200 + round)));
  assert.ok(changes() <= CHANGES_KEPT, `${changes()} kept`);
  same(world, "after more changes than are kept");
});

test("a tree over the limit is not kept, and one that grows past it is let go", { skip }, () => {
  const { sql } = fresh();
  for (const statement of HELD_FILES_SCHEMA) sql.exec(statement);
  const add = (n) => sql.exec("INSERT INTO ws_rows (id, path, kind, at) VALUES (?, ?, 'file', 1)", `x${n}`, `x${n}.md`);
  const held = heldFiles(sql, { max: 3 });
  for (const n of [1, 2, 3]) add(n);
  assert.equal(held.under("", "", true, null).length, 3);
  // Let go and said once: every whole listing after counts the rows again, without a line each.
  assert.deepEqual(
    reads(() => {
      add(4);
      assert.equal(held.under("", "", true, null), null);
      assert.equal(held.under("", "", true, null), null);
    }),
    [{ reason: "too_big", rows: 4, kept: false }],
  );
  sql.exec("DELETE FROM ws_rows WHERE id = 'x4'");
  assert.deepEqual(reads(() => held.under("", "", true, null)), [{ reason: "fits_again", rows: 3, kept: true }]);
});

/** The `held_files_read` lines logged while `work` ran, without the event's name. */
function reads(work) {
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(JSON.parse(line));
  try {
    work();
  } finally {
    console.log = log;
  }
  return lines.filter((line) => line.event === "held_files_read").map(({ event, ...line }) => line);
}

test("each read of the whole list says why and how many rows, and nothing from the rows", { skip }, () => {
  const { rows, transact } = fresh();
  rows.put([file("r1", "a/one.md"), file("r2", "a/two.md")]);
  assert.deepEqual(reads(() => whole(rows)), [{ reason: "first", rows: 2, kept: true }]);
  assert.deepEqual(reads(() => (rows.originate({ id: "r1", fields: { etag: "s" } }, 5), whole(rows))), [], "a save is taken, not read again");

  assert.throws(() =>
    transact(() => {
      rows.put([file("r3", "a/three.md", 6)]);
      whole(rows);
      throw new Error("no");
    }),
  );
  assert.deepEqual(reads(() => whole(rows)), [{ reason: "rolled_back", rows: 2, kept: true }]);

  const half = CHANGES_KEPT / 2 + 1;
  const many = (from) => Array.from({ length: half }, (_, n) => file(`m${from + n}`, `m/${from + n}.md`, 7));
  rows.put(many(0));
  assert.deepEqual(reads(() => whole(rows)), [{ reason: "many_changed", rows: half + 2, kept: true }]);

  rows.put(many(1000));
  rows.put(many(2000));
  assert.deepEqual(reads(() => whole(rows)), [{ reason: "behind", rows: half * 3 + 2, kept: true }]);
});

test("a read that fails is named on the next one", { skip }, () => {
  const { sql } = fresh();
  for (const statement of HELD_FILES_SCHEMA) sql.exec(statement);
  sql.exec("INSERT INTO ws_rows (id, path, kind, at) VALUES ('x', 'x.md', 'file', 1)");
  let broken = true;
  const held = heldFiles({
    exec: (query, ...binds) => {
      if (broken && query.includes("ORDER BY path")) throw new Error("no");
      return sql.exec(query, ...binds);
    },
  });
  assert.deepEqual(reads(() => held.under("", "", true, null)), []);
  broken = false;
  assert.deepEqual(reads(() => held.under("", "", true, null)), [{ reason: "after_failure", rows: 1, kept: true }]);
});

test("the shared rows cannot be changed, and a listing changed by its reader changes no other", { skip }, () => {
  const { rows } = fresh();
  rows.put([file("r1", "a/one.md"), file("r2", "a/two.md")]);
  const mine = whole(rows);
  assert.throws(() => (mine[0].path = "b/one.md"), TypeError);
  mine.length = 0;
  assert.equal(whole(rows).length, 2);
});

/** What each reader is listed, through both whole listings, having been listed before the change. */
const RULES = { etag: "m", accessVersion: 1, folders: [{ prefix: "a", visibility: "team" }, { prefix: "a/closed", visibility: "private" }, { prefix: "c", visibility: "@team-a" }], notes: [{ path: "a/held.md", visibility: "private" }] };
const PATHS = ["a/open.md", "a/held.md", "a/closed/x.md", "b/mine.md", "c/group.md"];

function readers({ members = null } = {}) {
  const world = fresh();
  world.rows.put(PATHS.map((path, n) => file(`r${n}`, path)));
  world.rows.putRules(RULES);
  const access = members === null ? null : workspaceMembers(world.sql);
  members?.(access);
  const listed = (reader) => {
    const judge = () => judgeFor(world.rows, reader, access);
    const manifest = manifestPage(world.rows, {}, judge());
    if (!manifest.served) return null;
    const paths = manifest.entries.map((entry) => entry.path);
    assert.deepEqual(treePage(world.rows, {}, judge()).entries.map((entry) => entry.path), paths);
    return paths;
  };
  return { ...world, access, listed };
}

test("a rule changed is what the very next listing goes by, narrower or wider", { skip }, () => {
  const { rows, listed, plain } = readers();
  const team = { scope: "team" };
  assert.deepEqual(listed(team), ["a/open.md"]);
  const rules = (change, accessVersion) => rows.putRules({ ...RULES, ...change, accessVersion });
  rules({ notes: [...RULES.notes, { path: "a/open.md", visibility: "private" }] }, 2);
  assert.deepEqual(listed(team), [], "one note held back");
  rules({ notes: [] }, 3);
  assert.deepEqual(listed(team), ["a/held.md", "a/open.md"], "a held note let go");
  rules({ folders: [{ prefix: "a", visibility: "private" }] }, 4);
  assert.deepEqual(listed(team), [], "the folder closed");
  // Written by anything at all, with no version to say so.
  plain.exec("UPDATE ws_meta SET value = ? WHERE name = 'rules:member'", JSON.stringify({ ...RULES, accessVersion: 4 }));
  assert.deepEqual(listed(team), ["a/open.md"]);
  plain.exec("DELETE FROM ws_meta WHERE name = 'rules:member'");
  assert.equal(listed(team), null, "no rules held: nothing is served");
});

test("a note moved is judged where it is now", { skip }, () => {
  const { rows, listed } = readers();
  const team = { scope: "team" };
  assert.deepEqual(listed(team), ["a/open.md"]);
  rows.originate({ id: "r0", fields: { path: "a/closed/open.md" } }, 5);
  assert.deepEqual(listed(team), [], "into a closed folder");
  rows.originate({ id: "r3", fields: { path: "a/open.md" } }, 6);
  assert.deepEqual(listed(team), ["a/open.md"], "another note at a path seen before");
});

test("one reader's answers are never another's", { skip }, () => {
  const { rows, listed } = readers();
  const all = [...PATHS].sort();
  for (let round = 0; round < 2; round += 1) {
    assert.deepEqual(listed({ scope: "private" }), all);
    assert.deepEqual(listed({ scope: "team" }), ["a/open.md"]);
    assert.deepEqual(listed({ scope: "team", groups: ["@team-a"] }), ["a/open.md", "c/group.md"]);
    assert.deepEqual(listed({ scope: "team", groups: ["@team-b"] }), ["a/open.md"]);
    assert.equal(listed({ scope: "team", audience: "guest" }), null, "no guest rules held");
  }
  rows.putRules({ ...RULES, folders: [] }, "guest");
  assert.deepEqual(listed({ scope: "team", audience: "guest" }), [], "a guest goes by the guest rules");
  assert.deepEqual(listed({ scope: "team" }), ["a/open.md"]);
});

test("someone taken out of a group, or out of the workspace, loses it on their next listing", { skip }, () => {
  const { access, listed } = readers({
    members: (members) => {
      members.put("members", [{ userId: "u1", personalWorkspaceId: "wsp", role: "editor", groups: ["team-a"], at: 1 }, { userId: "u2", personalWorkspaceId: "wsp", role: "owner", groups: [], at: 1 }]);
      members.setHome(ACCESS_HOMES.OBJECT);
    },
  });
  const ada = { scope: "team", userId: "u1" };
  const bo = { scope: "private", userId: "u2" };
  assert.deepEqual(listed(ada), ["a/open.md", "c/group.md"]);
  assert.equal(listed(bo).length, PATHS.length);
  access.put("members", [{ userId: "u1", personalWorkspaceId: "wsp", role: "editor", groups: [], at: 2 }]);
  assert.deepEqual(listed(ada), ["a/open.md"], "out of the group");
  access.put("members", [{ userId: "u2", personalWorkspaceId: "wsp", role: "editor", groups: [], at: 2 }]);
  assert.deepEqual(listed(bo), ["a/open.md"], "no longer an owner");
  access.remove("members", ["u1"], 3);
  assert.equal(listed(ada), null, "out of the workspace");
});

test("a listing with a depth is the same before the list is kept as after, and does not load it", { skip }, () => {
  const paths = ["top.md", "a/about.md", "a/1.md", "a/b/about.md", "a/b/c/1.md", "a0.md", "b/README.md", "é/1.md"];
  for (let n = 0; n < 60; n += 1) paths.push(`a/b/c/d/${n}.md`, `bots/o${n % 3}/b${n}/about.md`, `bots/o${n % 3}/b${n}/runs/${n}.md`);
  const put = paths.map((path, n) => file(`r${n}`, path));
  const shown = (row) => ({ path: row.path, etag: row.etag });
  for (const folder of ["", "a", "bots", "none"]) {
    for (const depth of [1, 2, 3]) {
      const { rows, asked } = fresh();
      rows.put(put);
      rows.putRules({ etag: "m", accessVersion: 1, folders: [{ prefix: "", visibility: "team" }], notes: [] }, "member");
      const judge = judgeFor(rows, { scope: "private" });
      const why = `${folder || "the top"}, depth ${depth}`;
      asked.length = 0;
      const before = manifestPage(rows, { folder, depth }, judge);
      assert.ok(!asked.some((query) => query.includes("COUNT(*) AS n FROM ws_rows")), `not loaded by ${why}`);
      const prefix = folder === "" ? "" : `${folder}/`;
      const wanted = put.filter(({ path }) => path.startsWith(prefix) && withinDepth(path.slice(prefix.length), depth)).map(shown);
      assert.deepEqual(before.entries.map(shown), wanted.sort((a, b) => compareKeys(a.path, b.path)), why);
      whole(rows);
      assert.deepEqual(manifestPage(rows, { folder, depth }, judge), before, `once kept: ${why}`);
      // A note saved since is in the next listing, kept or not.
      rows.put([file("new", `${prefix}0new.md`, 2)]);
      assert.ok(manifestPage(rows, { folder, depth }, judge).entries.some(({ path }) => path === `${prefix}0new.md`), `after a save: ${why}`);
    }
  }
});
