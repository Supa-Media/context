// The project index behind the Projects List (src/projects/object/projectIndex.js; SUPA-310, the brief at
// projects/project-metadata-index/brief.md in @supa). Each case compares the indexed answer (`index: "serve"`) with the
// old one (`index: "off"`, every note row read), so parity is what is pinned, not a copy of the expected list.
//
// Sabotage record, each confirmed to fail a case here (2026-12-23):
// - Dropping `sees` from the indexed branch of `projectList` failed "two readers with different grants" and every
//   serve-vs-old parity case.
// - Skipping the per-row etag check in `holders` failed "a write no mark saw is never served stale".
// - Skipping the sweep failed the backfill, shadow and every serve case (the index is never ready).
// - Serving with an uncertain key left failed "an uncertain key keeps the list on the old path".
// - Dropping a listed path at read time failed "a move, a delete and a restore".
// - Letting an older row keep its path over a newer one failed "a newer row at the same path wins it".
// - Sweeping every workspace object key, shared-editing history included (before 2026-12-23 22:00Z), failed "shared-
//   editing history is not swept" and "a note row naming a key outside the notes range".
// - The sweep marking a full page while the drain applied one (before 2026-12-23 evening) failed "a first build over
//   many pages finishes in a few reads"; reading every marked note's text again failed "the backfill reads at most
//   APPLY_BUDGET notes' text".
// - In the one statement for the list (2026-12-25), each of these failed "read together": no lookup by note id, no newest
//   row at a path, `gone` rows let in. Asking per project again or looking for the sheets, failed "the projects alone".
// - For the projects alone (`sheets: false`): returning every project whoever asks failed both "for a limited reader"
//   cases; listing a project whose stored note is gone failed "whose stored note is gone".
import { indexCatalog } from "../src/apps/indexCatalog.js";
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { isNotePath } from "../../../packages/shared/src/fileKinds.cjs";
import { APPLY_BUDGET, DRAIN_KEYS, MAX_TRIES } from "../src/workspaceStore/noteIndex.js";
import { projectIndexMode } from "../src/projects/object/projectIndex.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      if (!/^\s*(SELECT|INSERT|UPDATE|DELETE)/i.test(query) && query.includes(";")) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const statement = db.prepare(query);
      if (/^\s*(SELECT|EXPLAIN)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

/** One workspace object, wired as `workspaceStore.js` wires it unless `wired` is false (a write no mark saw). */
function world({ wired = true, budget } = {}) {
  const sql = durableSql();
  let facts = null;
  const kept = texObjects(sql, {
    onPut: (key, change) => wired && change.changed && facts?.noteIndexNoted(key),
    onDelete: (key) => wired && facts?.noteIndexNoted(key),
  });
  const rows = workspaceRows(sql);
  facts = workspaceFacts(sql, kept);
  const store = { objects: kept, rows, members: workspaceMembers(sql), facts, sdkBudget: budget };
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(store, request) }) } };
  return { sql, facts, kept, ws: workspaceClient(env, "ws_one") };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, { prefix: "projects/secret", visibility: "private" }], notes: [] };
const NOTES = [
  ["projects/kitchen/about.md", "---\nid: SUPA-7\nstatus: in progress\n---\n# Kitchen\n", 200],
  ["projects/kitchen/oven/about.md", "---\nid: SUPA-8\nstatus: to do\n---\n# Oven\n", 250],
  ["projects/quick.md", "---\nid: SUPA-3\nstatus: done\n---\n# Single-note project\n", 100],
  ["projects/menu/about.md", "---\nstatus: to do\n---\n# No id yet\n", 300],
  ["projects/secret/about.md", "---\nid: SUPA-12\n---\n# Private\n", 400],
  ["areas/finance/budget.md", "---\nid: SUPA-9\n---\n# Kept in an area\n", 3],
  ["inbox/ticket.md", "---\nid: ENG-9\n---\n# Another tracker's id\n", 6],
];

async function seeded(options) {
  const made = world(options);
  await made.ws.rows.put(NOTES.map(([path, , at], i) => ({ id: `n${i}`, noteId: ID(i + 1), path, kind: "file", created: at, at })));
  await made.ws.rules.put(RULES);
  for (let i = 0; i < NOTES.length; i++) await made.ws.bodies.put(`notes/${ID(i + 1)}.md`, NOTES[i][1]);
  await made.ws.setHome(HOMES.OBJECT);
  return made;
}

const team = { scope: "team", groups: [], audience: "member" };
const owner = { scope: "private", groups: [], audience: "member" };
const list = (ws, index, reader = owner) => ws.facts({ ask: "projectList", label: "SUPA", index, ...reader });

/** The indexed answer, after it is ready, against the old one. */
async function same(ws, reader = owner) {
  const old = await list(ws, "off", reader);
  const indexed = await list(ws, "serve", reader);
  assert.equal(indexed.index.answered, "index", JSON.stringify(indexed.index));
  // Lifecycles are the index's own addition (projectSheets.test.mjs); the rows are what the old way names.
  const rows = indexed.projects.map(({ lifecycle, ...row }) => row);
  assert.deepEqual(rows, old.projects);
  return rows;
}

test("the switch: off and serve are named, anything else is shadow", () => {
  assert.equal(projectIndexMode("off"), "off");
  assert.equal(projectIndexMode(" Serve "), "serve");
  assert.equal(projectIndexMode(undefined), "shadow");
  assert.equal(projectIndexMode("on"), "shadow");
});

test("shadow (the default) answers the old way, compares, and counts no difference", { skip }, async () => {
  const { ws } = await seeded();
  const old = await list(ws, "off");
  assert.equal(old.index, undefined);
  for (let i = 0; i < 3; i++) {
    const shadow = await ws.facts({ ask: "projectList", label: "SUPA", ...owner });
    assert.deepEqual(shadow.projects, old.projects);
    assert.equal(shadow.index.answered, "old, compared");
  }
  const health = (await list(ws, undefined)).index;
  assert.equal(health.ready, true);
  assert.equal(health.parity.differ, 0);
  assert.ok(health.parity.same >= 4);
  assert.deepEqual(
    old.projects.map(({ path }) => path),
    ["areas/finance/budget.md", "projects/kitchen/about.md", "projects/kitchen/oven/about.md", "projects/quick.md", "projects/secret/about.md"],
  );
});

test("serve matches the old answer, sub-projects and single-note projects included", { skip }, async () => {
  const { ws } = await seeded();
  const projects = await same(ws);
  assert.ok(projects.some(({ path }) => path === "projects/quick.md"));
  assert.ok(projects.some(({ path }) => path === "projects/kitchen/oven/about.md"));
  assert.ok(!projects.some(({ id }) => id === "ENG-9"));
});

test("two readers with different grants: each gets only what it may see, before anything is counted", { skip }, async () => {
  const { ws } = await seeded();
  const ownerRows = await same(ws, owner);
  const teamRows = await same(ws, team);
  assert.ok(ownerRows.some(({ id }) => id === "SUPA-12"));
  assert.ok(!teamRows.some(({ id }) => id === "SUPA-12"));
  assert.ok(teamRows.length < ownerRows.length);
  assert.ok(teamRows.every((row) => ownerRows.some((other) => other.path === row.path)));
});

test("read-your-writes: a saved id is listed on the next read, and a removed one is gone", { skip }, async () => {
  const { ws } = await seeded();
  await same(ws);
  await ws.bodies.put(`notes/${ID(4)}.md`, "---\nid: SUPA-40\nstatus: to do\n---\n# Now a project\n");
  assert.ok((await same(ws)).some(({ id, path }) => id === "SUPA-40" && path === "projects/menu/about.md"));
  await ws.bodies.put(`notes/${ID(1)}.md`, "---\nstatus: in progress\n---\n# Kitchen, id removed\n");
  assert.ok(!(await same(ws)).some(({ id }) => id === "SUPA-7"));
});

test("a write no mark saw is never served stale: the row's etag sends that read the old way", { skip }, async () => {
  const { sql, ws } = await seeded({ wired: false });
  await same(ws);
  await ws.bodies.put(`notes/${ID(3)}.md`, "---\nid: SUPA-33\nstatus: done\n---\n# Renumbered\n");
  // The sweep is past this key, so only the per-row etag check can catch it.
  sql.exec("UPDATE ws_project_index_state SET v = 'notes/~' WHERE k = 'sweep'");
  const fallback = await list(ws, "serve");
  assert.equal(fallback.index.answered, "fallback");
  assert.ok(fallback.projects.some(({ id }) => id === "SUPA-33"));
  assert.ok(!fallback.projects.some(({ id }) => id === "SUPA-3"));
  // Marked by that read, applied by the next.
  assert.ok((await same(ws)).some(({ id }) => id === "SUPA-33"));
});

test("a new id no mark saw is found by the sweep", { skip }, async () => {
  const { ws } = await seeded({ wired: false });
  await same(ws);
  await ws.bodies.put(`notes/${ID(4)}.md`, "---\nid: SUPA-41\n---\n# Unmarked\n");
  // The sweep marks it on the next read, which applies it in the same read.
  assert.ok((await same(ws)).some(({ id }) => id === "SUPA-41"));
});

test("a move, a delete and a restore follow the rows with no write to the index", { skip }, async () => {
  const { sql, ws } = await seeded();
  await same(ws);
  sql.exec("UPDATE ws_rows SET path = 'areas/kitchen.md', at = 500 WHERE id = 'n0'");
  const moved = await same(ws);
  assert.ok(moved.some(({ id, path }) => id === "SUPA-7" && path === "areas/kitchen.md"));
  sql.exec("UPDATE ws_rows SET gone = 1 WHERE id = 'n0'");
  assert.ok(!(await same(ws)).some(({ id }) => id === "SUPA-7"));
  sql.exec("UPDATE ws_rows SET gone = 0 WHERE id = 'n0'");
  assert.ok((await same(ws)).some(({ id }) => id === "SUPA-7"));
  // The text deleted: its row goes, and a recreated key is read again.
  await ws.bodies.delete(`notes/${ID(1)}.md`);
  assert.ok(!(await same(ws)).some(({ id }) => id === "SUPA-7"));
  assert.equal(sql.exec("SELECT key FROM ws_project_index WHERE key = ?", `notes/${ID(1)}.md`).toArray().length, 0);
  await ws.bodies.put(`notes/${ID(1)}.md`, "---\nid: SUPA-70\n---\n# Recreated\n");
  assert.ok((await same(ws)).some(({ id }) => id === "SUPA-70"));
});

test("a newer row at the same path wins it, as the old read decides", { skip }, async () => {
  const { ws } = await seeded();
  await ws.rows.put([{ id: "n99", noteId: ID(99), path: "projects/quick.md", kind: "file", created: 900, at: 900 }]);
  await ws.bodies.put(`notes/${ID(99)}.md`, "# Same path, no id\n");
  const projects = await same(ws);
  assert.ok(!projects.some(({ path }) => path === "projects/quick.md"));
});

test("an uncertain key keeps the list on the old path until it is repaired", { skip }, async () => {
  const { sql, ws } = await seeded();
  await same(ws);
  sql.exec("INSERT INTO ws_project_dirty (key, tries, next_at) VALUES (?, ?, 0)", `notes/${ID(2)}.md`, MAX_TRIES);
  const held = await list(ws, "serve");
  assert.equal(held.index.answered, "fallback");
  assert.equal(held.index.uncertain, 1);
  assert.deepEqual(held.projects, (await list(ws, "off")).projects);
  // A new write to it starts it over.
  await ws.bodies.put(`notes/${ID(2)}.md`, "---\nid: SUPA-8\nstatus: done\n---\n# Oven\n");
  await same(ws);
});

test("a key that fails to apply backs off and is never served meanwhile", { skip }, async () => {
  const { sql, ws } = await seeded();
  await same(ws);
  // A dirty key whose retry is not due yet: the list waits on it rather than serve without it.
  sql.exec("INSERT INTO ws_project_dirty (key, tries, next_at) VALUES (?, 3, ?)", `notes/${ID(2)}.md`, Date.now() + 60_000);
  assert.equal((await list(ws, "serve")).index.answered, "fallback");
  sql.exec("UPDATE ws_project_dirty SET next_at = 0");
  await same(ws);
});

test("losing the index loses nothing: it is built again and answers the old way meanwhile", { skip }, async () => {
  const { sql, ws } = await seeded();
  const before = await same(ws);
  for (const table of ["ws_project_index", "ws_project_dirty", "ws_project_index_state"]) sql.exec(`DELETE FROM ${table}`);
  const meanwhile = await list(ws, "serve");
  // The sweep ran within this read; a small workspace is built again at once.
  assert.deepEqual(meanwhile.projects.map(({ lifecycle, ...row }) => row), before);
  assert.deepEqual(await same(ws), before);
});

/** `many` notes, a third of them projects. */
async function manyNotes(many, options) {
  const made = world(options);
  const rows = Array.from({ length: many }, (_, i) => ({ id: `m${i}`, noteId: ID(i + 1), path: `projects/p${i}.md`, kind: "file", created: i, at: i }));
  for (let at = 0; at < many; at += 1_000) await made.ws.rows.put(rows.slice(at, at + 1_000));
  await made.ws.rules.put(RULES);
  for (let i = 0; i < many; i++) await made.ws.bodies.put(`notes/${ID(i + 1)}.md`, i % 3 === 0 ? `---\nid: SUPA-${i + 1}\n---\n# P\n` : "# Not one\n");
  await made.ws.setHome(HOMES.OBJECT);
  return made;
}

/** The same, every note's facts already read the old way, a budget a call. */
async function factsKept(many) {
  const made = await manyNotes(many);
  for (let i = 0; i < 9 && (await list(made.ws, "off")).error; i++);
  return made;
}

test("the backfill runs in bounded steps over a larger workspace", { skip }, async () => {
  const many = 1_200;
  const { ws } = await manyNotes(many);
  let answered = [];
  for (let i = 0; i < 6; i++) answered.push((await list(ws, "serve")).index.answered);
  assert.equal(answered.at(-1), "index");
  await same(ws);
  assert.equal((await list(ws, "off")).projects.length, many / 3);
});

test("a first build over many pages finishes in a few reads, and a write's mark is not carried over read after read", { skip }, async () => {
  // As production met it on 2026-12-23: an index added beside notes already stored, a few
  // keys marked by writes before the sweep came by. The sweep used to mark a full page while the drain applied one, so
  // those marks stayed dirty on every read and the build answered the old way until the last page.
  const many = 6_000;
  const { sql, ws } = await manyNotes(many, { wired: false });
  // The old way has read every note's facts, a budget per read, as production's List opens had.
  // A partial holder set is never a usable list or safe counter floor.
  for (let i = 0; i < 2; i++) {
    const cold = await list(ws, "off");
    assert.equal(cold.error, "retry_query");
    assert.equal(cold.projects, undefined);
  }
  assert.equal((await list(ws, "off")).projects.length, many / 3);
  sql.exec("CREATE TABLE IF NOT EXISTS ws_project_dirty (key TEXT PRIMARY KEY, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0)");
  for (let i = 0; i < 25; i++) sql.exec("INSERT INTO ws_project_dirty (key) VALUES (?)", `notes/${ID(many - i)}.md`);
  const reads = [];
  // Each column offered as a filter takes an equal share of what one read applies (`noteIndex.js` `drainKeys`).
  for (let i = 0; i < 4 * (1 + indexCatalog.filters.length + indexCatalog.values.length); i++) {
    const { index } = await list(ws, "serve");
    reads.push(index);
    if (index.answered === "index") break;
  }
  assert.ok(reads.every(({ dirty }) => dirty === 0), JSON.stringify(reads));
  assert.equal(reads.at(-1).answered, "index", JSON.stringify(reads));
  await same(ws);
});

test("a note a write marked isn't counted twice, so a first build that fits in one read is done in one", { skip }, async () => {
  // Every note marked as it was saved: the marks alone are over half of what one read applies.
  const share = Math.floor(DRAIN_KEYS / (1 + indexCatalog.filters.length + indexCatalog.values.length));
  const { sql, ws } = await factsKept(Math.floor(share * 0.6));
  assert.equal(Number(sql.exec("SELECT count(*) AS c FROM ws_project_dirty").toArray()[0].c), Math.floor(share * 0.6));
  const { index } = await list(ws, "serve");
  assert.equal(index.answered, "index", JSON.stringify(index));
  await same(ws);
});

test("a first build finishes over several reads with notes saved between them, and never marks more than it applies", { skip }, async () => {
  const many = 5_000;
  const { sql, ws } = await factsKept(many);
  // As an index added beside notes already stored: none is marked, and those saved from now on are.
  sql.exec("DELETE FROM ws_project_dirty");
  const reads = [];
  for (let i = 0; i < 20 && reads.at(-1)?.answered !== "index"; i++) {
    // Ahead of the sweep, behind it, and one more project.
    await ws.bodies.put(`notes/${ID(many - i)}.md`, `---\nid: SUPA-${9_000 + i}\n---\n# Changed\n`);
    await ws.bodies.put(`notes/${ID(i + 2)}.md`, `# Changed ${i}\n`);
    reads.push((await list(ws, "serve")).index);
  }
  assert.ok(reads.length > 1 && reads.length < 20, JSON.stringify(reads));
  assert.ok(reads.every(({ dirty }) => dirty === 0), JSON.stringify(reads));
  assert.equal(reads.at(-1).answered, "index");
  await same(ws);
});

test("the backfill reads at most APPLY_BUDGET notes' text per list read; the rest waits, and the list answers the old way meanwhile", { skip }, async () => {
  const { sql, ws } = await manyNotes(1_200);
  // No facts read yet: every apply reads its text.
  const first = await ws.facts({ ask: "projectList", label: "SUPA", index: "serve", ...owner });
  assert.equal(first.index.answered, "fallback");
  // The fallback itself reads facts, so the next read copies the rest from them.
  assert.ok(first.index.dirty > 0);
  assert.equal(Number(sql.exec("SELECT count(*) AS c FROM ws_project_index").toArray()[0].c), APPLY_BUDGET);
  for (let i = 0; i < indexCatalog.values.length; i++) await list(ws, "serve");
  await same(ws);
});

test("shared-editing history is not swept: a workspace with many saved operations is built in one read", { skip }, async () => {
  // As production met it on 2026-12-23: a key per saved operation under .context/collaboration/ made the first build walk hundreds of
  // thousands of keys that never hold front matter, 2,000 per list read.
  const { sql, ws } = await seeded();
  for (let i = 0; i < 25_000; i++) await ws.bodies.put(`.context/collaboration/v1/operations/doc${i % 50}/${String(i).padStart(8, "0")}.json`, "{}");
  // Rows the index kept for them before it covered only notes go too.
  sql.exec("INSERT INTO ws_project_index (key, id, etag) VALUES ('.context/collaboration/v1/documents/old.json', NULL, 'e')");
  sql.exec("INSERT INTO ws_project_dirty (key) VALUES ('.context/collaboration/v1/documents/old.json')");
  sql.exec("DELETE FROM ws_project_index_state");
  const first = await list(ws, "serve");
  assert.equal(first.index.answered, "index", JSON.stringify(first.index));
  assert.equal(Number(sql.exec("SELECT count(*) AS c FROM ws_project_index WHERE key NOT LIKE 'notes/%'").toArray()[0].c), 0);
  assert.equal(Number(sql.exec("SELECT count(*) AS c FROM ws_project_dirty").toArray()[0].c), 0);
  await same(ws);
});

test("a note row naming a key outside the notes range is listed the old way", { skip }, async () => {
  const { ws } = await seeded();
  await same(ws);
  const key = ".context/collaboration/v1/documents/odd.json";
  await ws.bodies.put(key, "---\nid: SUPA-40\n---\n# Kept elsewhere\n");
  await ws.rows.put([{ id: "odd", noteId: ID(40), path: "projects/odd.md", kind: "file", storageKey: key, created: 500, at: 500 }]);
  const answer = await list(ws, "serve");
  assert.equal(answer.index.answered, "fallback");
  assert.deepEqual(answer.projects, (await list(ws, "off")).projects);
});

/** What the list held when each project's object and rows were asked for one at a time (before SUPA-322), kept to compare with. */
function oneAtATime(sql) {
  const first = (query, ...binds) => sql.exec(query, ...binds).toArray()[0];
  const found = [];
  for (const { key, id, etag } of sql.exec("SELECT key, id, etag FROM ws_project_index WHERE id > '' ORDER BY id").toArray()) {
    if (first("SELECT etag FROM objects WHERE key = ?", key)?.etag !== etag) return null;
    const row =
      first("SELECT path, at FROM ws_rows WHERE storage_key = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", key) ??
      first("SELECT path, at FROM ws_rows WHERE note_id = ? AND storage_key IS NULL AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", key.slice("notes/".length, -".md".length));
    if (row === undefined || !isNotePath(row.path)) continue;
    const top = first("SELECT storage_key, note_id FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", row.path);
    if ((top.storage_key ?? `notes/${top.note_id}.md`) === key) found.push({ path: row.path, id, updatedAt: row.at });
  }
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** `count` notes that hold an id, and rows for them in every state a tree gets into, by a repeatable draw. */
function scattered(sql, facts, kept, count, seed) {
  let drawn = seed;
  const draw = (below) => (drawn = (drawn * 48271) % 2147483647) % below;
  for (let n = 1; n <= count; n += 1) kept.put(`notes/${ID(n)}.md`, `---\nid: SUPA-${n}\n---\n# ${n}\n`);
  let at = 0;
  for (let n = 0; n < count * 2; n += 1) {
    const note = 1 + draw(count);
    // Few paths, so rows meet at one; no key on some rows; some gone, some folders, some no note at all.
    const path = `projects/p${draw(count)}/${draw(12) === 0 ? "photo.png" : "about.md"}`;
    sql.exec(
      "INSERT INTO ws_rows (id, note_id, path, kind, storage_key, at, gone) VALUES (?, ?, ?, ?, ?, ?, ?)",
      `r${n}`, ID(note), path, draw(15) === 0 ? "folder" : "file", draw(3) === 0 ? null : `notes/${ID(note)}.md`, (at += 1 + draw(5)), draw(5) === 0 ? 1 : 0,
    );
  }
  assert.equal(facts.projectList({ label: "SUPA", index: "serve" }, () => true).index.answered, "index");
}

test("read together, the projects are the ones read one at a time, whatever state their rows are in", { skip }, () => {
  let listed = 0;
  let left = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const { sql, facts, kept } = world();
    scattered(sql, facts, kept, 40, seed);
    const { projects, index } = facts.projectList({ label: "SUPA", index: "serve" }, () => true);
    const before = oneAtATime(sql);
    assert.equal(index.answered, "index");
    assert.deepEqual(projects.map(({ path, id, updatedAt }) => ({ path, id, updatedAt })), before, `seed ${seed}`);
    listed += before.length;
    left += 40 - before.length;
  }
  assert.ok(listed > 200 && left > 200, `some are listed and some are not: ${listed}, ${left}`);
});

test("the projects alone are the same projects, with no sheet looked for, in no more statements for more of them", { skip }, () => {
  const asked = (count) => {
    const { sql, facts, kept } = world();
    scattered(sql, facts, kept, count, 7);
    let statements = 0;
    const whole = facts.projectList({ label: "SUPA", index: "serve" }, () => true).projects.map(({ lifecycle, ...row }) => row);
    const { exec } = sql;
    sql.exec = (query, ...binds) => {
      statements += 1;
      assert.ok(!query.includes("ws_project_sheets") && !binds.some((bind) => String(bind).endsWith("lifecycle.csv")), "no sheet is looked for");
      return exec(query, ...binds);
    };
    const alone = facts.projectList({ label: "SUPA", index: "serve", sheets: false }, () => true);
    assert.deepEqual([alone.projects, alone.index.answered], [whole, "index"]);
    return statements;
  };
  assert.equal(asked(200), asked(20));
});

/** The projects alone, as a bot's check-in asks for them (`asks/finishedWork.js`). */
const ALONE = { label: "SUPA", index: "serve", sheets: false };

test("the projects alone, for a limited reader under the workspace's own rules, are the ones the old way gives", { skip }, async () => {
  const { ws } = await seeded();
  await same(ws);
  const ids = {};
  for (const [name, reader] of Object.entries({ owner, team })) {
    const alone = await ws.facts({ ask: "projectList", ...ALONE, ...reader });
    assert.deepEqual(alone.index, { answered: "index" }, "answered by the index, with no sheets");
    assert.deepEqual(alone.projects, (await list(ws, "off", reader)).projects);
    ids[name] = alone.projects.map(({ id }) => id);
  }
  // The private folder's project and the one in an area no rule opens are the owner's alone.
  assert.deepEqual(ids, { owner: ["SUPA-9", "SUPA-7", "SUPA-8", "SUPA-3", "SUPA-12"], team: ["SUPA-7", "SUPA-8", "SUPA-3"] });
});

test("the projects alone, for a limited reader, whatever state their rows are in", { skip }, () => {
  let shown = 0;
  let hidden = 0;
  for (let seed = 1; seed <= 20; seed += 1) {
    const { sql, facts, kept } = world();
    scattered(sql, facts, kept, 40, seed);
    const every = oneAtATime(sql);
    // Every third folder is one this reader may not see.
    const sees = (path) => Number(/^projects\/p(\d+)\//.exec(path)[1]) % 3 !== 0;
    const alone = facts.projectList(ALONE, sees);
    assert.equal(alone.index.answered, "index");
    assert.deepEqual(alone.projects, every.filter(({ path }) => sees(path)), `seed ${seed}`);
    assert.deepEqual(facts.projectList(ALONE, () => false).projects, []);
    shown += alone.projects.length;
    hidden += every.length - alone.projects.length;
  }
  assert.ok(shown > 50 && hidden > 50, `some are shown and some are not: ${shown}, ${hidden}`);
});

test("a project whose stored note is gone is not listed, whether or not the index was told", { skip }, async () => {
  for (const wired of [true, false]) {
    const { sql, ws } = await seeded({ wired });
    const alone = async (reader) => await ws.facts({ ask: "projectList", ...ALONE, ...reader });
    const before = (await alone(owner)).projects;
    assert.ok(before.some(({ id }) => id === "SUPA-7") && before.some(({ id }) => id === "SUPA-12"));
    // Their rows stay: only the text is gone.
    for (const n of [1, 5]) await ws.bodies.delete(`notes/${ID(n)}.md`);
    // Not told, and with the sweep past these keys, only the row's own check can catch it.
    if (!wired) sql.exec("UPDATE ws_project_index_state SET v = 'notes/~' WHERE k = 'sweep'");
    const left = before.filter(({ id }) => id !== "SUPA-7" && id !== "SUPA-12");
    const first = await alone(owner);
    assert.equal(first.index.answered, wired ? "index" : "fallback");
    assert.deepEqual(first.projects, left);
    assert.deepEqual(first.projects, (await list(ws, "off")).projects);
    // The next read is the index's own, and it still leaves them out, for a limited reader too.
    for (const reader of [owner, team]) {
      const next = await alone(reader);
      assert.equal(next.index.answered, "index");
      assert.deepEqual(next.projects, (await list(ws, "off", reader)).projects);
    }
  }
});

function traceSql(sql) {
  const statements = [];
  const exec = sql.exec;
  sql.exec = (query, ...args) => {
    statements.push(query);
    return exec(query, ...args);
  };
  return statements;
}

test("project previews count cold notes without writes, counter queries or a second workspace scan", { skip }, async () => {
  const { sql, facts, ws } = await seeded();
  await ws.bodies.put(`notes/${ID(4)}.md`, "---\nid: SUPA-40\n---\n# Numbered\n");
  sql.exec("DELETE FROM ws_facts");
  const statements = traceSql(sql);
  const preview = facts.projectIds({ purpose: "preview", label: "SUPA" }, () => true);
  assert.equal(preview.projects.length, 5);
  assert.ok(preview.projects.some(p => p.id === "SUPA-40"));
  assert.ok(statements.every(q => /^\s*SELECT/i.test(q)), "no cache repair or numbered stamp");
  for (const purpose of ["list", "backfill"]) {
    const result = facts.projectIds({ purpose, label: "SUPA" }, () => true);
    assert.deepEqual(result, preview);
  }
  assert.equal(statements.filter(q => q.includes("r.path LIKE '%.md'")).length, 3);
  // When Projects was last turned off is looked up once by the preview and once by the pass; the list asks nothing.
  const offAsked = q => /FROM ws_project_ids WHERE k IN \(\?, \?\)/.test(q);
  assert.equal(statements.filter(offAsked).length, 2);
  assert.ok(!statements.some(q => !offAsked(q) && /props LIKE|ws_project_index|SELECT .* FROM ws_project_ids/.test(q)));
});

test("the backfill floor uses the index, including hidden old labels outside the folder, with a stale fallback", { skip }, async () => {
  const { sql, ws } = await seeded({ wired: false });
  await ws.facts({ ask: "projectIdNext", label: "OLD", ...owner });
  await ws.bodies.put(`notes/${ID(6)}.md`, "---\nid: OLD-50\n---\n# Budget\n");
  await ws.bodies.put(`notes/${ID(7)}.md`, "---\nid: ENG-99\n---\n# External\n");
  await same(ws);
  const statements = traceSql(sql);
  const ask = () => ws.facts({ ask: "projectIds", purpose: "backfill", label: "SUPA", ...team });
  const result = await ask();
  assert.equal(result.top, 50);
  assert.ok(!result.projects.some(row => row.path.includes("secret") || row.path.includes("budget")));
  assert.ok(!statements.some(q => q.includes("props LIKE")));
  assert.equal(statements.filter(q => q.includes("r.path LIKE '%.md'")).length, 1);

  await ws.bodies.put(`notes/${ID(5)}.md`, "---\nid: SUPA-70\n---\n# Hidden\n");
  sql.exec("UPDATE ws_project_index_state SET v = 'notes/~' WHERE k = 'sweep'");
  statements.length = 0;
  const fallback = await ask();
  assert.equal(fallback.top, 70);
  assert.equal(statements.filter(q => q.includes("r.path LIKE '%.md'")).length, 2, "the projects folders, then every note for the numbers elsewhere");
  assert.deepEqual(fallback.projects, result.projects);
  assert.ok(statements.some(q => q.includes("props LIKE")));
});

test("a workspace with more notes than one ask reads still lists and numbers its projects", { skip }, async () => {
  const { sql, facts, ws } = await seeded();
  await same(ws);
  sql.exec("UPDATE ws_rows SET path = 'Archive/Projects/menu/about.md' WHERE path = 'projects/menu/about.md'");
  sql.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20001) INSERT INTO ws_rows (id, kind, path, at, gone) SELECT 'm' || i, 'file', 'inbox/mail/m' || i || '.md', i, 0 FROM n");
  const statements = traceSql(sql);
  const projects = ["projects/quick.md", "projects/kitchen/about.md", "projects/kitchen/oven/about.md", "Archive/Projects/menu/about.md", "projects/secret/about.md"];
  for (const purpose of ["preview", "list", "backfill"]) {
    const answer = facts.projectIds({ purpose, label: "SUPA" }, () => true);
    assert.deepEqual(answer.projects?.map(({ path }) => path), projects, purpose);
    if (purpose === "backfill") assert.equal(answer.top, 12);
  }
  const walks = statements.filter(q => q.includes("r.path LIKE '%.md'"));
  assert.equal(walks.length, 3);
  for (const walk of walks) {
    const plan = sql.exec(`EXPLAIN QUERY PLAN ${walk}`, "projects/", "projects0", "archive/projects/", "archive/projects0", ...Array((walk.match(/\?/g) ?? []).length - 4).fill("")).toArray().map(({ detail }) => detail);
    assert.ok(plan.some(line => /ws_rows_path_folded/.test(line)) && !plan.some(line => /^SCAN r\b/.test(line)), plan.join("; "));
  }
  // A projects folder whose name SQLite can't fold is looked for among every note, which here are too many.
  assert.equal(facts.projectIds({ purpose: "preview", roots: ["Projés"] }, () => true).error, "project_list_too_large");
  sql.exec("DELETE FROM ws_rows WHERE path LIKE 'inbox/mail/%'");
  sql.exec("UPDATE ws_rows SET path = 'PROJÉS/menu/about.md' WHERE path = 'Archive/Projects/menu/about.md'");
  const found = facts.projectIds({ purpose: "preview", roots: ["Projés"] }, () => true);
  assert.ok(found.projects?.some(({ path }) => path === "PROJÉS/menu/about.md"), JSON.stringify(found));
});

test("a projects folder with more notes than one ask reads is still refused", { skip }, async () => {
  const { sql, facts } = await seeded();
  sql.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20001) INSERT INTO ws_rows (id, kind, path, at, gone) SELECT 'm' || i, 'file', 'projects/kitchen/mail/m' || i || '.md', i, 0 FROM n");
  assert.equal(facts.projectIds({ purpose: "preview" }, () => true).error, "project_list_too_large");
});

test("a pass that goes on to every note is charged for them once, whatever the projects folder is called", { skip }, async () => {
  for (const root of ["projects", "Projés", "Work"]) {
    const { sql, facts } = await seeded();
    sql.exec("UPDATE ws_rows SET path = ? || substr(path, 9) WHERE path LIKE 'projects/%'", root);
    sql.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 11000) INSERT INTO ws_rows (id, kind, path, at, gone) SELECT 'm' || i, 'file', ? || '/kitchen/mail/m' || i || '.md', i, 0 FROM n", root);
    facts.projectIds({ purpose: "backfill", label: "SUPA", roots: [root] }, () => true);
    // The index can't answer, so the numbers in use are looked for in every note.
    sql.exec("INSERT INTO ws_project_dirty (key, tries) VALUES ('notes/gone.md', 10)");
    const statements = traceSql(sql);
    const answer = facts.projectIds({ purpose: "backfill", label: "SUPA", roots: [root] }, () => true);
    assert.equal(answer.error, undefined, root);
    assert.equal(answer.top, 12, root);
    assert.ok(answer.projects.some(({ path }) => path === `${root}/kitchen/about.md`), root);
    assert.ok(statements.some(q => q.includes("props LIKE")), root);
  }
});

test("a hidden project overflow stops before per-note reads or numbering", { skip }, () => {
  const { sql, facts } = world();
  for (let i = 0; i <= 2000; i++) {
    sql.exec("INSERT INTO ws_rows (id, kind, path, at, gone) VALUES (?, 'file', ?, 1, 0)", "p" + i, "projects/p" + i + "/about.md");
  }
  const statements = traceSql(sql);
  assert.equal(facts.projectIds({ purpose: "backfill" }, () => false).error, "project_list_too_large");
  assert.ok(!statements.some(q => /INSERT|UPDATE|DELETE|SELECT props FROM/.test(q)));
});

test("a cold fallback cannot number against a partial floor and subsequent calls make progress", { skip }, async () => {
  const { ws, sql, facts } = await seeded();
  for (let i = 100; i < 2105; i++) {
    await ws.bodies.put("notes/" + ID(i) + ".md", i === 2104 ? "---\nid: SUPA-900\n---\n" : "# Plain\n");
    sql.exec("INSERT INTO ws_rows (id, note_id, kind, path, at, gone) VALUES (?, ?, 'file', ?, ?, 0)", "p" + i, ID(i), "areas/n" + i + ".md", i);
  }
  const ask = () => facts.projectIds({ label: "SUPA", purpose: "backfill" }, p => p.startsWith("projects/"));
  const first = ask();
  assert.equal(first.error, "retry_query");
  assert.equal(first.top, undefined);
  assert.equal(first.projects, undefined);
  assert.ok(sql.exec("SELECT count(*) AS n FROM ws_facts").toArray()[0].n <= 2000);
  assert.equal(ask().top, 900);
});

test("a project facts denial covers list, discovery, lookup, counters and list property batches", { skip }, async () => {
  const { sdkBudget } = await import("../src/workspaceStore/sdkBudget.js");
  const { meteredSql } = await import("../src/observability/sqlMeter.js");
  const meter = meteredSql({ exec: () => ({ rowsRead: 500000, rowsWritten: 500000 }) });
  const points = [];
  const budget = sdkBudget(meter, p => points.push(p), () => 100);
  const { ws } = await seeded({ budget });
  for (const [ask, op] of [["projectIdNext", "maintenance"], ["projectIds", "indexes"]]) {
    budget.query(op, "app", () => meter.sql.exec("work"));
    const denied = await ws.facts({ ask, ...owner });
    assert.equal(denied.error, "query_budget_exceeded");
    assert.equal(points.at(-1).app, "projects");
  }
  for (const ask of ["workspaceIndex", "projectList", "projectIdFind", "projectSheetsHeld", "projectIndexParity", "props"]) {
    const denied = await ws.facts({ ask, projectList: true, paths: [], ...owner });
    assert.equal(denied.error, "query_budget_exceeded");
  }
  assert.deepEqual((await ws.facts({ ask: "props", paths: [], ...owner })).props, []);
});

test("a lifecycle pass reserves its write ceiling before discovery and dry runs still work", { skip }, async () => {
  const { sdkBudget } = await import("../src/workspaceStore/sdkBudget.js");
  const { meteredSql } = await import("../src/observability/sqlMeter.js");
  const budget = sdkBudget(meteredSql({}), () => {}, () => 0);
  const { ws, sql } = await seeded({ budget });
  const pass = { ask: "projectIds", purpose: "list", lifecyclePass: true, ...owner };
  for (let i = 0; i < 7; i++) assert.ok(Array.isArray((await ws.facts(pass)).projects));
  const statements = traceSql(sql);
  assert.equal((await ws.facts(pass)).error, "query_budget_exceeded");
  assert.ok(!statements.some(q => q.includes("r.path LIKE '%.md'")));
  assert.ok(Array.isArray((await ws.facts({ ...pass, lifecyclePass: false, purpose: "preview" })).projects));
});

test("declarative indexes share the note store, apply visibility and order projected rows, then maintain only dirty notes", { skip }, async () => {
  const { defineApp } = await import("../../../packages/sdk/app.js");
  const { compileIndexes } = await import("../src/apps/indexCatalog.js");
  const app = defineApp({ id: "alerts", name: "Alerts", schemaVersion: 1, version: "1.0.0", permissions: ["notes.read"], actions: [], views: [], indexes: [
    { id: "open", version: 2, scope: "workspace", where: { field: "status", op: "equals", value: "to do" },
      fields: ["status"], orderBy: { field: "updatedAt", direction: "desc" }, include: [] },
    { id: "any", version: 1, scope: "workspace", where: { field: "status", op: "present" },
      fields: ["status"], orderBy: { field: "path", direction: "desc" }, include: [] },
  ] });
  const { sql, kept, ws, facts: previous } = await seeded();
  previous.projectList({ index: "serve", label: "SUPA" }, () => true);
  const facts = workspaceFacts(sql, kept, { catalog: compileIndexes([app]) });
  const ask = (changes = {}) => facts.workspaceIndex({ app: "alerts", indexId: "open", version: 2, ...changes },
    path => !path.includes("/oven/"));
  const statements = traceSql(sql);
  assert.equal(ask({ version: 1 }).error, "index_version_mismatch");
  assert.equal(ask({ app: "projects" }).error, "unknown_index");
  assert.equal(statements.length, 0);
  const rows = ask().notes;
  assert.deepEqual(rows.map(row => row.path), ["projects/menu/about.md"]);
  assert.deepEqual(JSON.parse(rows[0].props), { properties: { status: "to do" } });
  assert.equal(rows[0].noteId, ID(4));
  assert.equal(rows[0].lifecycle, undefined);
  const paths = () => ask({ indexId: "any", version: 1 }).notes.map(row => row.path);
  assert.deepEqual(paths(), ["projects/quick.md", "projects/menu/about.md", "projects/kitchen/about.md"]);
  statements.length = 0;
  assert.deepEqual(ask().notes, rows);
  assert.ok(!statements.some(q => /r.path LIKE|FROM ws_facts WHERE key =|INSERT INTO ws_note_matches/i.test(q)));
  await ws.bodies.put("notes/" + ID(3) + ".md", "---\nstatus: to do\n---\n# Changed\n");
  assert.deepEqual(ask().notes.map(row => row.path), ["projects/menu/about.md", "projects/quick.md"]);
  await ws.bodies.put("notes/" + ID(4) + ".md", "# Removed\n");
  assert.deepEqual(ask().notes.map(row => row.path), ["projects/quick.md"]);
  statements.length = 0;
  await ws.bodies.put("notes/" + ID(3) + ".md", "---\nstatus: to do\n---\n# Body only\n");
  assert.deepEqual(ask().notes.map(row => row.path), ["projects/quick.md"]);
  assert.ok(!statements.some(q => /(?:INSERT INTO|DELETE FROM) ws_note_matches/.test(q)), "stable postings are not rewritten");
  sql.exec("UPDATE ws_rows SET path = ? WHERE note_id = ?", "areas/moved.md", ID(3));
  assert.deepEqual(ask().notes.map(row => row.path), ["areas/moved.md"]);
  // An obsolete posting must withhold the whole snapshot and queue its
  // repair. A later explicit read can use the corrected posting list.
  sql.exec("INSERT INTO ws_note_matches (key, selector) VALUES (?, ?)", "notes/" + ID(1) + ".md", JSON.stringify(app.indexes[0].where));
  assert.deepEqual(ask(), { served: true, error: "retry_query" });
  assert.deepEqual(ask().notes.map(row => row.path), ["areas/moved.md"]);
});

test("the installed workspace ID selector uses the warmed index with no property fan-out", { skip }, async () => {
  const { sql, ws } = await seeded();
  const ask = () => ws.facts({ ask: "workspaceIndex", app: "projects", indexId: "workspace", version: 1, label: "SUPA", ...team });
  await list(ws, "serve", team);
  const statements = traceSql(sql);
  const reply = await ask();
  assert.deepEqual(reply.notes.map(row => row.path), ["projects/kitchen/about.md", "projects/kitchen/oven/about.md", "projects/quick.md"]);
  assert.equal(JSON.parse(reply.notes[0].props).properties.id, "SUPA-7");
  assert.ok(!statements.some(q => /r.path LIKE|FROM ws_facts WHERE key =|INSERT INTO ws_note_matches/i.test(q)));
  assert.equal(statements.filter(q => /JOIN ws_facts/.test(q)).length, 1);
  assert.ok(!statements.some(q => /JOIN ws_facts/.test(q) && q.includes("ws_rows")), "projection reuses the selected keys");
  assert.ok(reply.notes.every(row => !("key" in row)), "storage keys remain object-local");
});

test("a new property declaration backfills in bounded pages and survives retirement and reintroduction", { skip }, async () => {
  const { defineApp } = await import("../../../packages/sdk/app.js");
  const { compileIndexes } = await import("../src/apps/indexCatalog.js");
  const app = defineApp({ id: "alerts", name: "Alerts", version: "1.0.0", schemaVersion: 1, permissions: ["notes.read"],
    actions: [], views: [], indexes: [{ id: "current", scope: "workspace", version: 1, fields: ["status"],
      where: { field: "status", op: "present" }, orderBy: { field: "path", direction: "asc" }, include: [] }] });
  const { sql, ws, kept, facts } = await seeded();
  for (let i = 100; i < 230; i++) {
    sql.exec("INSERT INTO ws_rows (id, note_id, kind, path, at, gone) VALUES (?, ?, 'file', ?, ?, 0)", "p" + i, ID(i), "areas/n" + i + ".md", i);
    await ws.bodies.put("notes/" + ID(i) + ".md", "---\nstatus: open\n---\n");
  }
  facts.projectList({ index: "serve" }, () => true);
  const install = () => workspaceFacts(sql, kept, { catalog: compileIndexes([app]) });
  const ask = api => api.workspaceIndex({ app: "alerts", indexId: "current", version: 1 }, path => path.startsWith("areas/n"));
  const api = install();
  assert.deepEqual(ask(api), { served: true, error: "retry_query" });
  assert.ok(sql.exec("SELECT count(*) AS n FROM ws_note_matches").toArray()[0].n <= 128);
  assert.equal(ask(api).notes.length, 130);
  // A new version with the same rule keeps those rows: it answers at once.
  const next = defineApp({ ...app, version: "1.1.0", schemaVersion: 2, indexes: [{ ...app.indexes[0], version: 2, fields: ["status", "due"] }],
    migrations: [{ from: 1, to: 2, indexes: [{ id: "current", from: 1, to: 2 }] }] });
  const held = () => sql.exec("SELECT key, selector FROM ws_note_matches ORDER BY key").toArray();
  const before = held();
  const upgraded = workspaceFacts(sql, kept, { catalog: compileIndexes([next]) });
  assert.equal(upgraded.workspaceIndex({ app: "alerts", indexId: "current", version: 2 }, path => path.startsWith("areas/n")).notes.length, 130);
  assert.deepEqual(held(), before);
  // Retire the final property selector and edit a note while only the
  // workspace ID declaration is installed. Cached matches cannot survive.
  const retired = workspaceFacts(sql, kept);
  await ws.bodies.put("notes/" + ID(101) + ".md", "# no status\n");
  retired.projectList({ index: "serve" }, () => true);
  const again = install();
  assert.equal(ask(again).error, "retry_query");
  assert.equal(ask(again).notes.length, 129);
  // Retired keys still count against admission, even if the underlying
  // note index was rebuilt without a matching live note.
  const selector = JSON.stringify(app.indexes[0].where);
  for (let i = 0; i < 2001; i++) {
    sql.exec("INSERT INTO ws_note_matches (key, selector) VALUES (?,?)", "notes/-old" + i + ".md", selector);
  }
  assert.deepEqual(ask(again), { served: true, error: "project_list_too_large" });
});
