// A workspace object's own word index (src/workspaceStore/searchIndex.js) and the gateway's search answered out of it
// (src/search/objectSearch.js): each note is indexed in the tier the member rules give it, a changed body, a moved note
// and a removed one are found by the next search, a search over the budget says `waiting` and a build catches up, the
// object refuses asks it should, and the gateway's live canSee still decides what is shown.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { workspaceSearch, QUERY_ROWS, QUERY_BYTES, BUILD_BYTES } from "../src/workspaceStore/searchIndex.js";
import { serveWorkspaceStore, parsedRules } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { objectSearchAnswer } from "../src/search/objectSearch.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

const TEAM = "notes_team_fts";
const PRIVATE = "notes_private_fts";
const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const MEMBER = (folders, notes = [], accessVersion = 1) => ({ etag: `m.${accessVersion}`, accessVersion, folders, notes });
const TEAM_PLANS = [{ prefix: "plans", visibility: "team" }];
const ask = (table, word, limit = 50) => ({ table, match: `"${word}"`, prefix: "", limit });
const paths = (rows) => rows.map((row) => row.path);

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

function objectWith(clock = { now: 1_000 }) {
  const sql = durableSql();
  const objects = texObjects(sql, { now: () => clock.now });
  const rows = workspaceRows(sql);
  const store = { objects, rows, marks: workspaceMarks(sql, { now: () => clock.now }), search: workspaceSearch(sql, { rows, objects }), sql };
  const call = async (op, fields = {}) => {
    const response = await serveWorkspaceStore(store, new Request("https://ws/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId: "w1" }) }));
    return { status: response.status, body: await response.json() };
  };
  return { store, call, clock };
}

/** A note's body, put the way the gateway's bucket client puts it (`texStore/wire.js` `put`). */
async function putBody(object, noteId, text) {
  const response = await serveWorkspaceStore(object.store, new Request("https://ws/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "put", key: `notes/${noteId}.md`, options: {} })) }, body: text }));
  assert.equal(response.status, 200);
}

async function row(object, n, path, at = 10) {
  await object.call("ws.apply", { rows: [{ id: `r${n}`, noteId: ID(n), path, kind: "file", storageKey: `notes/${ID(n)}.md`, at }], at });
}

async function note(object, n, path, text, at = 10) {
  await putBody(object, ID(n), text);
  await row(object, n, path, at);
}

/** A workspace whose home is its object and whose member rules are `folders`. */
async function seeded(folders = TEAM_PLANS) {
  const object = objectWith();
  await object.call("ws.home", { home: HOMES.OBJECT });
  await object.call("ws.apply", { rules: { member: MEMBER(folders) } });
  return object;
}

test("a team note and a private note are indexed in their own tables, and each table answers only its tier", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/team.md", "# Team\nlantern plan");
  await note(object, 2, "root.md", "# Private\nlantern private");
  const answer = await object.call("ws.search", { asks: [ask(TEAM, "lantern"), ask(PRIVATE, "lantern")] });
  assert.equal(answer.body.served, true);
  assert.deepEqual(paths(answer.body.answers[0]), ["plans/team.md"]);
  assert.deepEqual(paths(answer.body.answers[1]), ["root.md"]);
});

test("a hit's snippet is the whole line it is on, never a twelve-word window that cuts off its start", { skip }, async () => {
  // Core benchmark q14 (2026-11-05): "…40 m from Harbor Linen Mill, by October 20" hid "twill" in all six runs.
  const object = await seeded();
  const line = "- [ ] Place the fabric order for the twill trousers: 40 m from Harbor Linen Mill, by October 20";
  await note(object, 1, "plans/todo.md", `# To do\n\n- [ ] Order swatches from the knit mill\n${line}\n- [ ] Send the line sheet to the shop`);
  const [hit] = (await object.call("ws.search", { asks: [ask(TEAM, "20")] })).body.answers[0];
  assert.equal(hit.snippet.split("\n")[0], line, "the line is whole, from its start");
  assert.equal(hit.snippet.includes("…"), false);
  assert.equal("chunk" in hit, false, "the chunk the line was cut from stays in the object");
});

test("a changed body, a moved note and a removed note are found by the next search", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/a.md", "# A\nalpha beacon");
  const search = async (word) => paths((await object.call("ws.search", { asks: [ask(TEAM, word)] })).body.answers[0]);
  assert.deepEqual(await search("alpha"), ["plans/a.md"]);

  object.clock.now += 10;
  await putBody(object, ID(1), "# A\nbravo beacon");
  assert.deepEqual(await search("alpha"), [], "the old word is gone");
  assert.deepEqual(await search("bravo"), ["plans/a.md"], "the new word is found");

  object.clock.now += 10;
  await object.call("ws.apply", { rows: [{ id: "r1", noteId: ID(1), path: "plans/moved/a.md", kind: "file", storageKey: `notes/${ID(1)}.md`, at: 30 }], at: 30 });
  assert.deepEqual(await search("bravo"), ["plans/moved/a.md"], "the new path is carried");

  object.clock.now += 10;
  await object.call("ws.apply", { rows: [], removed: ["r1"], at: 40 });
  assert.deepEqual(await search("bravo"), [], "a removed note is no longer found");
});

test("a change to the member rules re-tiers a note: found in the private table, not the team one", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/a.md", "# A\ncedar token");
  const answer = async (table) => paths((await object.call("ws.search", { asks: [ask(table, "cedar")] })).body.answers[0]);
  assert.deepEqual(await answer(TEAM), ["plans/a.md"]);

  await object.call("ws.apply", { rules: { member: MEMBER([], [], 2) } });
  assert.deepEqual(await answer(TEAM), [], "no longer a team note");
  assert.deepEqual(await answer(PRIVATE), ["plans/a.md"], "now a private note");
});

// Sabotage: put `allRowsDirty()` back for every change of rules and the search after it is not served.
test("a change of rules that moves one folder's tier leaves the rest alone: the next search is still served", { skip }, async () => {
  const object = await seeded([...TEAM_PLANS, { prefix: "notes", visibility: "team" }]);
  const many = 4 * QUERY_ROWS;
  for (let n = 1; n <= many; n += 1) await note(object, n, `notes/n${n}.md`, `# N${n}\nharbor`);
  await note(object, many + 1, "plans/a.md", "# A\nharbor cedar");
  assert.deepEqual((await object.call("ws.search.build")).body, { served: true, waiting: 0 });

  // Only plans/ changes tier (team to private); the many notes under notes/ keep theirs.
  await object.call("ws.apply", { rules: { member: MEMBER([{ prefix: "notes", visibility: "team" }], [], 2) } });
  const after = await object.call("ws.search", { asks: [ask(TEAM, "cedar"), ask(PRIVATE, "cedar"), ask(TEAM, "harbor", 500)] });
  assert.equal(after.body.served, true, "the search right after the change is answered here, not by the search database");
  assert.deepEqual(paths(after.body.answers[0]), [], "plans/a.md is no longer team");
  assert.deepEqual(paths(after.body.answers[1]), ["plans/a.md"], "it is private now");
  assert.equal(after.body.answers[2].length, many, "the notes whose tier did not move are all still found as team");
});

test("a search over the budget says waiting, and a build catches up so the next search is served", { skip }, async () => {
  const object = await seeded();
  const many = 2 * QUERY_ROWS + 5;
  for (let n = 1; n <= many; n += 1) await note(object, n, `plans/n${n}.md`, `# N${n}\nmarble`);
  const first = await object.call("ws.search", { asks: [ask(TEAM, "marble")] });
  assert.equal(first.body.served, false);
  assert.ok(first.body.waiting > 2 * QUERY_ROWS, "every changed note is still waiting");

  const built = await object.call("ws.search.build");
  assert.deepEqual(built.body, { served: true, waiting: 0 });
  const second = await object.call("ws.search", { asks: [ask(TEAM, "marble", 500)] });
  assert.equal(second.body.served, true);
  assert.equal(second.body.answers[0].length, many);
});

// Sabotage: drop the byte check from `catchUp` and the first build indexes all three, failing `waiting`.
test("a build stops at its text budget, a note longer than it still indexed whole and alone", { skip }, async () => {
  const object = await seeded();
  const long = "# Long\n" + "sequoia ".repeat(Math.ceil(BUILD_BYTES / 8) + 10);
  await note(object, 1, "plans/long.md", long);
  await note(object, 2, "plans/b.md", "# B\nsequoia");
  await note(object, 3, "plans/c.md", "# C\nsequoia");
  const first = await object.call("ws.search.build");
  assert.equal(first.body.waiting, 2, "the long note spent the call");
  const second = await object.call("ws.search.build");
  assert.equal(second.body.waiting, 0);
  const answer = await object.call("ws.search", { asks: [ask(TEAM, "sequoia", 500)] });
  assert.equal(new Set(paths(answer.body.answers[0])).size, 3);
});

test("a search with a long note waiting is not served, and does not index it inline", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/a.md", "# A\nfern");
  assert.equal((await object.call("ws.search", { asks: [ask(TEAM, "fern")] })).body.served, true);
  await putBody(object, ID(1), "# A\n" + "fern ".repeat(QUERY_BYTES));
  await note(object, 2, "plans/b.md", "# B\nfern");
  const answer = await object.call("ws.search", { asks: [ask(TEAM, "fern")] });
  assert.equal(answer.body.served, false, "the second note waits behind the long one");
});

test("the search is not served while the object is not the home of the notes", { skip }, async () => {
  const object = objectWith();
  await object.call("ws.apply", { rules: { member: MEMBER(TEAM_PLANS) } });
  await note(object, 1, "plans/a.md", "# A\nquartz");
  assert.deepEqual((await object.call("ws.search", { asks: [ask(TEAM, "quartz")] })).body, { served: false });
  assert.deepEqual((await object.call("ws.search.build")).body, { served: false });
});

test("asks naming another table, an empty match, a row cap outside 1 to 500, more than eight asks, or a bad stats ask are refused", { skip }, async () => {
  const object = await seeded();
  const refused = [
    [ask("ws_rows", "x")],
    [{ ...ask(TEAM, "x"), match: "" }],
    [ask(TEAM, "x", 0)],
    [ask(TEAM, "x", 501)],
    Array.from({ length: 9 }, () => ask(TEAM, "x")),
    [],
    [{ table: TEAM, stats: [] }],
    [{ table: TEAM, stats: Array.from({ length: 25 }, (_, i) => `w${i}`) }],
    [{ table: TEAM, stats: [""] }],
    [{ table: TEAM, stats: ["x".repeat(65)] }],
  ];
  for (const asks of refused) {
    const answer = await object.call("ws.search", { asks });
    assert.equal(answer.status, 422, JSON.stringify(asks));
    assert.equal(answer.body.error, "refused");
  }
});

test("the gateway's search answers out of the object and keeps only what its live canSee shows", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/a.md", "# A\nwillow");
  await note(object, 2, "plans/b.md", "# B\nwillow");
  // The object indexed plans/a.md as team; the gateway's live rules now hold it private, and canSee decides.
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(object.store, request) }) } };
  const store = { objectSearch: workspaceClient(env, "w1"), defer: () => assert.fail("a served search defers nothing") };
  const live = parsedRules({ folders: TEAM_PLANS, notes: [{ path: "plans/a.md", visibility: "private" }] });
  const trace = new Map();
  const answer = await objectSearchAnswer(store, "team", live.rules, live.overrides, "willow", "", { set: (key, value) => trace.set(key, value) });
  assert.deepEqual(answer.hits.map((hit) => hit.key), ["plans/b.md"]);
  assert.equal(answer.matchCount, 1, "the count is taken after canSee");
  assert.equal(trace.get("objectSearch"), "served");
});

test("while the object is catching up the gateway answers null and defers one catch-up pass", { skip }, async () => {
  let built = 0;
  const deferred = [];
  const store = {
    objectSearch: {
      search: async () => ({ served: false, waiting: 3 }),
      searchBuild: async () => {
        built += 1;
        return { served: true, waiting: 0 };
      },
    },
    defer: (promise) => deferred.push(promise),
  };
  const live = parsedRules(MEMBER(TEAM_PLANS));
  const trace = new Map();
  const answer = await objectSearchAnswer(store, "team", live.rules, live.overrides, "willow", "", { set: (key, value) => trace.set(key, value) });
  assert.equal(answer, null);
  assert.equal(deferred.length, 1);
  assert.ok(deferred[0] instanceof Promise);
  await deferred[0];
  assert.equal(built, 1);
  assert.equal(trace.get("objectSearch"), "catching_up");
});

// Sabotage: drop the text triggers (`textTriggers`) and this fails: the row did not change, only its text.
test("a body written again in the same millisecond is indexed again", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/a.md", "# A\n\nmarigold");
  assert.deepEqual(paths((await object.call("ws.search", { asks: [ask(TEAM, "marigold")] })).body.answers[0]), ["plans/a.md"]);
  await putBody(object, ID(1), "# A\n\nzinnia");
  const after = (await object.call("ws.search", { asks: [ask(TEAM, "zinnia"), ask(TEAM, "marigold")] })).body.answers;
  assert.deepEqual(paths(after[0]), ["plans/a.md"]);
  assert.deepEqual(paths(after[1]), []);
});

// A person's own Tex notes live in this object's Tex tables (`store/texRouting.js`); a group chat's home does not.
// Sabotage: drop the Tex branch of `textAt` and the first assertion fails.
test("a person's Tex note is found from its Tex tables; a group chat's home note is not indexed here", { skip }, async () => {
  const { TEX_TABLES } = await import("../src/texStore/objects.js");
  const object = await seeded([{ prefix: "tex", visibility: "team" }]);
  const tex = texObjects(object.store.sql, { tables: TEX_TABLES });
  await tex.put(`notes/${ID(7)}.md`, new TextEncoder().encode("# About\n\nhollyhock"), {});
  await object.call("ws.apply", { rows: [{ id: "r7", noteId: ID(7), path: "tex/about.md", kind: "file", storageKey: `tex/person:w1/notes/${ID(7)}.md`, at: 10 }], at: 10 });
  await object.call("ws.apply", { rows: [{ id: "r8", noteId: ID(8), path: "tex/groups/g/memory.md", kind: "file", storageKey: `tex/chat:abc/notes/${ID(8)}.md`, at: 11 }], at: 11 });
  const answer = (await object.call("ws.search", { asks: [ask(TEAM, "hollyhock")] })).body;
  assert.equal(answer.served, true);
  assert.deepEqual(paths(answer.answers[0]), ["tex/about.md"]);
});

test("a stats ask counts a table's chunks and the chunks holding each word, quoted so a word is never an operator, and every row then carries its word counts", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/a.md", "# Budget\nwillow willow oak");
  await note(object, 2, "plans/b.md", "# B\nwillow");
  await note(object, 3, "plans/c.md", "# C\nnothing here");
  const answer = await object.call("ws.search", { asks: [ask(TEAM, "willow"), { table: TEAM, stats: ["willow", "oak", "absent", "or", "near"] }] });
  assert.equal(answer.status, 200);
  const [rows, stats] = answer.body.answers;
  assert.equal(stats.n >= 3, true, "every chunk of the table is counted");
  assert.deepEqual(stats.df, { willow: 2, oak: 1, absent: 0, or: 0, near: 0 });
  const a = rows.find((row) => row.path === "plans/a.md");
  assert.equal(a.words.tf.willow, 2);
  assert.equal(a.words.tf.oak, 1);
  assert.equal(typeof a.words.len, "number");
  assert.equal("chunk" in a, false, "the chunk itself never travels");
  // Without a stats ask the rows are as before.
  const plain = await object.call("ws.search", { asks: [ask(TEAM, "willow")] });
  assert.equal("words" in plain.body.answers[0][0], false);
});

// A cross-workspace search asks every workspace for its chunk count (`search/sharedWords.js`). A count with no MATCH on
// an FTS5 table walks every row of its text, inside the object, on every such search (production, 2026-11-28: a
// Claude search's `ws.search` p50 468 ms / p95 13.3 s against 33 ms / 1.7 s for one workspace). The count comes from
// the table's docsize rows instead: the same number, one row per chunk, kept by FTS5 itself.
// Sabotage: count `FROM ${table}` again in `statsOf` and the "never walks" assertion fails.
test("a stats ask counts a table's chunks exactly, after edits and removals, without walking the full-text table", { skip }, async () => {
  const object = await seeded([{ prefix: "plans", visibility: "team" }, { prefix: "own", visibility: "private" }]);
  const long = Array.from({ length: 400 }, (_, i) => `willow line ${i} with enough words to make chunks`).join("\n");
  await note(object, 1, "plans/a.md", `# A\n${long}`);
  await note(object, 2, "plans/b.md", "# B\nwillow");
  await note(object, 3, "own/c.md", "# C\nwillow oak");
  const exact = (table) => Number(object.store.sql.exec(`SELECT count(*) AS n FROM ${table}`).toArray()[0].n);
  const seen = [];
  const exec = object.store.sql.exec;
  object.store.sql.exec = (query, ...binds) => (seen.push(query), exec.call(object.store.sql, query, ...binds));
  const stats = async () => (await object.call("ws.search", { asks: [ask(TEAM, "willow"), { table: TEAM, stats: ["willow"] }, { table: PRIVATE, stats: ["willow"] }] })).body.answers;
  let [, team, own] = await stats();
  object.store.sql.exec = exec;
  assert.equal(exact(TEAM) > 2, true, "the long note is several chunks");
  assert.equal(team.n, exact(TEAM));
  assert.equal(own.n, exact(PRIVATE));
  assert.equal(seen.some((query) => new RegExp(`^SELECT\\b.*\\bFROM (${TEAM}|${PRIVATE})\\s*$`, "s").test(query.trim())), false, "a stats ask never walks the full-text table");
  // A note shortened and one removed: the count follows, exactly.
  await note(object, 1, "plans/a.md", "# A\nwillow", 20);
  await object.call("ws.apply", { rows: [{ id: "r2", noteId: ID(2), path: "plans/b.md", kind: "file", storageKey: `notes/${ID(2)}.md`, gone: true, at: 21 }], at: 21 });
  [, team, own] = await stats();
  assert.equal(team.n, exact(TEAM));
  assert.equal(own.n, exact(PRIVATE));
});

test("asked for word statistics, the gateway's object search sums them over its tables and gives each hit its counts; not asked, it sends no stats ask", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/a.md", "# A\nwillow oak");
  await note(object, 2, "plans/b.md", "# B\nwillow");
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(object.store, request) }) } };
  const sent = [];
  const client = workspaceClient(env, "w1");
  const store = { objectSearch: { ...client, search: (asks) => (sent.push(asks), client.search(asks)) }, defer: () => {} };
  const live = parsedRules(MEMBER(TEAM_PLANS));
  const trace = { set: () => {} };
  const asked = await objectSearchAnswer(store, "team", live.rules, live.overrides, "willow oak", "", trace, { wordStats: true });
  assert.deepEqual(asked.wordStats.df, { willow: 2, oak: 1 });
  assert.equal(asked.wordStats.n >= 2, true);
  const a = asked.hits.find((hit) => hit.key === "plans/a.md");
  assert.deepEqual(a.words.tf, { willow: 1, oak: 1 });
  assert.equal(sent[0].some((one) => Array.isArray(one.stats)), true);
  sent.length = 0;
  const plain = await objectSearchAnswer(store, "team", live.rules, live.overrides, "willow oak", "", trace);
  assert.equal(plain.wordStats, undefined);
  assert.equal(plain.hits.some((hit) => "words" in hit), false);
  assert.equal(sent.flat().some((one) => Array.isArray(one.stats)), false, "a search that will not use statistics never asks for them");
});

test("an object that refuses the stats ask (older code mid-deploy) still answers the search, without the shared scale", { skip }, async () => {
  const object = await seeded();
  await note(object, 1, "plans/a.md", "# A\nwillow");
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(object.store, request) }) } };
  const client = workspaceClient(env, "w1");
  const store = { objectSearch: { ...client, search: (asks) => (asks.some((one) => one.stats) ? Promise.reject(new Error("refused")) : client.search(asks)) }, defer: () => {} };
  const live = parsedRules(MEMBER(TEAM_PLANS));
  const answer = await objectSearchAnswer(store, "team", live.rules, live.overrides, "willow", "", { set: () => {} }, { wordStats: true });
  assert.deepEqual(answer.hits.map((hit) => hit.key), ["plans/a.md"]);
  assert.equal(answer.wordStats, undefined);
});

test("a folder's own note indexed before folder names counted gets its folder's name in place, unread", { skip }, async () => {
  const object = await seeded();
  await note(object, 40, "plans/instant-pages/about.md", "# Reopen saved pages safely\n\nzinnia");
  const find = async () => paths((await object.call("ws.search", { asks: [{ ...ask(TEAM, "instant"), match: '{title headings} : ("instant")' }] })).body.answers[0]);
  assert.deepEqual(await find(), ["plans/instant-pages/about.md"]);
  const { sql } = object.store;
  sql.exec(`UPDATE ${TEAM} SET headings = 'about' WHERE path = 'plans/instant-pages/about.md'`);
  assert.deepEqual(await find(), [], "done once, it is not looked at again");
  sql.exec("DELETE FROM ws_search_meta WHERE name IN ('names_by_folder', 'names_by_path')");
  assert.deepEqual(await find(), ["plans/instant-pages/about.md"]);
  const held = sql.exec(`SELECT headings FROM ${TEAM} WHERE path = 'plans/instant-pages/about.md'`).toArray()[0].headings;
  assert.equal(held.split("\n")[0], "instant-pages about");
  assert.ok(!held.split("\n").slice(1).includes("about"));
});

test("a moved folder note goes by its new folder's name, never its old one", { skip }, async () => {
  const object = await seeded();
  const find = async (word) => paths((await object.call("ws.search", { asks: [{ ...ask(TEAM, word), match: `{title headings} : ("${word}")` }] })).body.answers[0]);
  await note(object, 41, "plans/merger/about.md", "# Overview\n\nzinnia");
  assert.deepEqual(await find("merger"), ["plans/merger/about.md"]);
  await row(object, 41, "plans/launch/about.md", 20);
  assert.deepEqual(await find("launch"), ["plans/launch/about.md"]);
  assert.deepEqual(await find("merger"), []);
});

test("a note is found by a folder two above it, and by its new one alone once that folder moves", { skip }, async () => {
  const object = await seeded();
  const search = async (query) => {
    const client = { search: async (asks) => (await object.call("ws.search", { asks })).body };
    const live = parsedRules(MEMBER(TEAM_PLANS));
    return (await objectSearchAnswer({ objectSearch: client, defer: () => {} }, "team", live.rules, live.overrides, query, "", { set: () => {} })).hits;
  };
  await note(object, 60, "plans/reading-group/luke/untitled.md", "# Untitled\n\nA story of a shepherd.");
  await note(object, 61, "plans/rota.md", "# Rota\n\nLuke missed the reading for his group.");
  const [first] = await search("reading group luke");
  assert.equal(first.key, "plans/reading-group/luke/untitled.md");
  assert.ok(!first.loose, "its folders hold the words: it is not an any-word hit");
  await row(object, 60, "plans/supper-club/luke/untitled.md", 20);
  assert.equal((await search("supper club luke"))[0].key, "plans/supper-club/luke/untitled.md");
  assert.ok(!(await search("reading group luke")).some((hit) => hit.key.includes("supper-club") && !hit.loose), "the old folder's name is gone");
});

test("an index already named by the nearest folder gets the folders above in place, and spends nothing on the rest", { skip }, async () => {
  const object = await seeded();
  const { sql } = object.store;
  for (let n = 300; n < 310; n += 1) await note(object, n, `plans/a-${n}/creed.md`, "# Overview\n\nzinnia");
  await note(object, 311, "plans/zebra/luke/creed.md", "# Overview\n\nzinnia");
  while ((await object.call("ws.search.build")).body.waiting > 0);
  const path = "plans/zebra/luke/creed.md";
  sql.exec(`UPDATE ${TEAM} SET headings = 'luke creed' WHERE path = '${path}'`);
  sql.exec("DELETE FROM ws_search_meta WHERE name = 'names_by_path'");
  sql.exec("INSERT OR REPLACE INTO ws_search_meta (name, value) VALUES ('names_by_folder', 'done')");
  await object.call("ws.search", { asks: [ask(TEAM, "zinnia")] });
  const headings = sql.exec(`SELECT headings FROM ${TEAM} WHERE path = '${path}'`).toArray()[0].headings.split("\n");
  assert.equal(headings[0], "zebra luke creed", "reached on the first call: the ten before it needed no write");
  assert.ok(!headings.includes("luke creed"));
});

test("a pass the nearest-folder names had half done picks up where they stopped", { skip }, async () => {
  const object = await seeded();
  const { sql } = object.store;
  for (let n = 320; n < 330; n += 1) await note(object, n, `plans/a-${n}/creed.md`, "# Overview\n\nzinnia");
  await note(object, 331, "plans/zebra/creed.md", "# Overview\n\nzinnia");
  while ((await object.call("ws.search.build")).body.waiting > 0);
  sql.exec(`UPDATE ${TEAM} SET headings = 'creed' WHERE path = 'plans/zebra/creed.md'`);
  sql.exec("DELETE FROM ws_search_meta WHERE name = 'names_by_path'");
  sql.exec("INSERT OR REPLACE INTO ws_search_meta (name, value) VALUES ('names_by_folder', 'plans/a-329/creed.md')");
  await object.call("ws.search", { asks: [ask(TEAM, "zinnia")] });
  assert.equal(sql.exec(`SELECT headings FROM ${TEAM} WHERE path = 'plans/zebra/creed.md'`).toArray()[0].headings.split("\n")[0], "zebra creed");
});

test("notes are named eight a call, until none is left, and a log is left as it is", { skip }, async () => {
  const object = await seeded();
  const { sql } = object.store;
  for (let n = 100; n < 120; n += 1) await note(object, n, `plans/folder-${n}/creed.md`, "# Overview\n\nzinnia");
  await note(object, 180, "plans/folder-180/retired/creed.md", "# Overview\n\nzinnia");
  while ((await object.call("ws.search.build")).body.waiting > 0);
  sql.exec(`UPDATE ${TEAM} SET headings = 'creed'`);
  sql.exec("DELETE FROM ws_search_meta WHERE name IN ('names_by_folder', 'names_by_path')");
  const named = async () => (await object.call("ws.search", { asks: [{ ...ask(TEAM, "folder"), match: '{title headings} : ("folder")' }] })).body.answers[0].length;
  assert.deepEqual([await named(), await named(), await named()], [8, 16, 20]);
  assert.equal(sql.exec(`SELECT headings FROM ${TEAM} WHERE path = 'plans/folder-180/retired/creed.md'`).toArray()[0].headings, "creed");
});

test("a folder's name alone never lifts its notes over the one note that answers", { skip }, async () => {
  const object = await seeded([{ prefix: "book-club", visibility: "team" }, { prefix: "events", visibility: "team" }]);
  await note(object, 200, "events/rota.md", "# Rota\n\nThe book club in November: Ada will host.");
  for (let n = 201; n < 215; n += 1) await note(object, n, `book-club/t${n}.md`, "# Snacks\n\nWhat we ate.");
  while ((await object.call("ws.search.build")).body.waiting > 0);
  const client = { search: async (asks) => (await object.call("ws.search", { asks })).body };
  const live = parsedRules({ folders: [{ prefix: "book-club", visibility: "team" }, { prefix: "events", visibility: "team" }], notes: [] });
  const find = async (query) => (await objectSearchAnswer({ objectSearch: client, defer: () => {} }, "team", live.rules, live.overrides, query, "", { set: () => {} })).hits.map((hit) => hit.key);
  assert.deepEqual(await find("book club november host"), ["events/rota.md"]);
  await note(object, 215, "book-club/creed.md", "# How we behave\n\nBe kind.");
  assert.equal((await find("club creed"))[0], "book-club/creed.md", "beside a word of its own, the folder's name counts");
});
