// SUPA-461 PR 3 code-check fix regressions:
// privacy of bm25 corpus statistics (tier word tables), packed meaning vectors, bounded word scanning and inline
// embedding, alarm backoff, refused-passage isolation, gateway matchCount over live access, row-grant prefilter,
// meaning crowding fail-closed, word re-tier on rule change, and wipe refusing later re-sync.
import { test } from "node:test";
import assert from "node:assert/strict";

import { durableSqlite } from "./durableSqlite.mjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { HOMES, workspaceClient } from "../src/workspaceStore/api.js";
import { SEARCH_BUSY_MESSAGE } from "../src/workspaceStore/searchOutbox.js";
import { parsedRules } from "../src/workspaceStore/serve.js";
import { SearchStore } from "../src/searchStore.js";
import { searchStoreClient } from "../src/searchStoreClient.js";
import { objectSearchAnswer } from "../src/search/objectSearch.js";
import { prefilterForReader } from "../src/searchStoreParts.js";
import { ACCESS_HOMES } from "../src/workspaceStore/access.js";
import { WORD_SCAN_PAGES } from "../src/searchStoreServe.js";
import { MEANING_MIN_SCORE } from "../src/search/meaning/serve.js";

const ID = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const MEMBER_RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [
    { prefix: "projects", visibility: "team" },
    { prefix: "private", visibility: "private" },
    { prefix: "shared", visibility: "team" },
  ],
  notes: [],
};
const GUEST_RULES = { etag: "g.1", accessVersion: 1, folders: [{ prefix: "shared", visibility: "team" }], notes: [] };
const GUEST = { scope: "team", groups: [], audience: "guest" };

function vectorFor(text) {
  const value = new Array(1024).fill(0.01);
  const words = String(text).toLowerCase();
  if (words.includes("lantern")) value[0] = 10;
  if (words.includes("banana")) value[1] = 10;
  if (words.includes("needle")) value[2] = 10;
  if (words.includes("badword")) value[3] = 10;
  return value;
}

function makeState(disk, alarms) {
  return {
    id: { toString: () => "object-id" },
    storage: {
      sql: disk.sql,
      transactionSync: disk.transact,
      getAlarm: async () => alarms?.at(-1) ?? null,
      setAlarm: async (at) => {
        alarms?.push(at);
      },
      deleteAlarm: async () => {},
      sync: async () => {},
    },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
    waitUntil() {},
  };
}

function world(t, { ai = null } = {}) {
  t.mock.method(Date, "now", () => 1_000_000);
  const wsDisk = durableSqlite();
  const alarms = [];
  const aiCalls = [];
  const activeAi = ai ?? {
    run: async (_model, { text }) => {
      aiCalls.push(text);
      return { data: text.map(vectorFor) };
    },
  };
  const wsHeld = new WorkspaceStore(makeState(wsDisk), { CONTEXT_SEARCH_OUTBOX: "on", CONTEXT_GREP_INDEX: "off", CONTEXT_SEARCH_SPLIT_SERVE: "on", AI: activeAi });
  const ws = wsHeld.ready();
  ws.rows.pinWorkspace("ws-1");
  ws.rows.setHome(HOMES.OBJECT);
  ws.rows.putRules(MEMBER_RULES, "member");
  ws.rows.putRules(GUEST_RULES, "guest");
  let version = 10;
  const addNote = async (n, { path = `projects/note-${n}.md`, body = `# Note ${n}\nhello world ${n}\n` } = {}) => {
    ws.rows.put([{ id: `r${n}`, noteId: ID(n), path, kind: "file", etag: `row-etag-${n}`, uploaded: 1, at: (version += 1) }]);
    const saved = await ws.objects.put(`notes/${ID(n)}.md`, body);
    return { rowId: `r${n}`, path, key: `notes/${ID(n)}.md`, textEtag: saved.etag };
  };
  const wsNamespace = { idFromName: (name) => name, get: () => ({ fetch: (request) => wsHeld.fetch(request) }) };
  const ssDisk = durableSqlite();
  const ssEnv = { CONTEXT_SEARCH_OUTBOX: "on", CONTEXT_SEARCH_SPLIT_SHADOW: "on", CONTEXT_SEARCH_SPLIT_SERVE: "on", WORKSPACE_STORE: wsNamespace, AI: activeAi };
  const search = new SearchStore(makeState(ssDisk, alarms), ssEnv);
  const ssNamespace = {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: (request) => {
        if (name !== "search:ws-1") return Promise.resolve(Response.json({ error: "bad_request" }, { status: 400 }));
        return search.fetch(request);
      },
    }),
  };
  const gatewayEnv = { WORKSPACE_STORE: wsNamespace, SEARCH_STORE: ssNamespace, AI: activeAi, CONTEXT_SEARCH_OUTBOX: "on", CONTEXT_SEARCH_SPLIT_SERVE: "on" };
  const ss = async (op, fields = {}) => {
    const response = await search.fetch(
      new Request("https://search-store.internal/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, workspaceId: "ws-1", ...fields }) }),
    );
    return { status: response.status, body: await response.json() };
  };
  const ssRows = (sql) => ssDisk.sql.exec(sql).toArray();
  return { ws, search, addNote, ss, gatewayEnv, alarms, aiCalls, ssRows, split: (reader = GUEST) => searchStoreClient(gatewayEnv, "ws-1", reader) };
}

test("word ranking uses the reader tier's corpus only: a private note never reorders visible bm25 hits", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: `# A\n${"needle "}${"filler ".repeat(9)}\n` });
  await w.addNote(2, { path: "shared/b.md", body: `# B\n${"needle ".repeat(2)}${"filler ".repeat(198)}\n` });
  await w.addNote(3, { path: "private/p.md", body: `# P\n${"other ".repeat(20001)}\n` });
  const base = (await w.ss("ss.word", { query: "needle", reader: GUEST })).body;
  assert.equal(base.served, true, JSON.stringify(base));
  assert.deepEqual(base.hits.map((hit) => hit.key), ["shared/a.md", "shared/b.md"]);
  // The large private note is indexed in the private table only, so team bm25 statistics never see it.
  assert.equal(w.ssRows("SELECT COUNT(*) AS n FROM ss_word_team WHERE ss_word_team MATCH '\"other\"'")[0].n, 0);
  assert.ok(w.ssRows("SELECT COUNT(*) AS n FROM ss_word_private WHERE ss_word_private MATCH '\"other\"'")[0].n > 0);
  assert.ok(!JSON.stringify(base).includes("private/"));

  // A private note holding the query word does not enter team stats, counts or hits.
  await w.addNote(4, { path: "private/needle.md", body: "# Needle\nneedle needle needle\n" });
  const after = (await w.ss("ss.word", { query: "needle", reader: GUEST, stats: ["needle"] })).body;
  assert.deepEqual(after.hits.map((hit) => hit.key), ["shared/a.md", "shared/b.md"]);
  assert.equal(after.matchCount, 2);
  assert.equal(after.wordStats.df.needle, 2);
});

test("word index re-tiers when member rules change and hides stale team statistics", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# A\nneedle alpha\n" });
  await w.ss("ss.sync");
  assert.equal((await w.ss("ss.word", { query: "needle", reader: GUEST })).body.hits.length, 1);
  w.ws.rows.putRules(
    { ...MEMBER_RULES, etag: "m.2", accessVersion: 2, folders: [{ prefix: "shared", visibility: "private" }, { prefix: "projects", visibility: "team" }, { prefix: "private", visibility: "private" }] },
    "member",
  );
  const after = (await w.ss("ss.word", { query: "needle", reader: GUEST })).body;
  assert.equal(after.served, true, JSON.stringify(after));
  assert.deepEqual(after.hits, []);
  assert.equal(w.ssRows("SELECT COUNT(*) AS n FROM ss_word_team WHERE ss_word_team MATCH '\"needle\"'")[0].n, 0);
  assert.equal(w.ssRows("SELECT COUNT(*) AS n FROM ss_word_private WHERE ss_word_private MATCH '\"needle\"'")[0].n, 1);
});

test("gateway matchCount recounts over live canSee using countKeys", async () => {
  const rules = parsedRules(GUEST_RULES);
  const fake = async () => ({
    served: true,
    hits: [{ key: "shared/a.md", title: "A", snippets: ["ok"] }],
    matchCount: 3,
    matchCountIsFloor: false,
    countKeys: ["shared/a.md", "private/p.md", "shared/seed.md"],
    wordStats: { n: 5, df: { needle: 5 } },
  });
  const out = await objectSearchAnswer({ searchSplit: { word: fake } }, "team", rules.rules, rules.overrides, "needle", "", { set() {} }, { apart: "shared/seed.md" });
  assert.deepEqual(out.hits.map((hit) => hit.key), ["shared/a.md"]);
  assert.equal(out.matchCount, 1);
  assert.equal(out.matchCountIsFloor, true);
  assert.equal(out.wordStats, undefined);
});

test("copied-rules prefilter narrows row-token names like judgedReader", () => {
  const rules = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "shared", visibility: "team" }, { prefix: "gated", visibility: "@#rowtoken2" }], notes: [] };
  const snapshot = {
    member: rules,
    guest: GUEST_RULES,
    membersHome: ACCESS_HOMES.OBJECT,
    groupNames: ["g"],
    members: [{ userId: "u1", role: "member", groups: ["g"], rowNames: [] }],
  };
  const reader = { scope: "team", audience: "member", groups: ["@g", "@#rowtoken2"], userId: "u1" };
  const denied = prefilterForReader(snapshot, reader);
  assert.equal(denied.ok, true);
  assert.equal(denied.sees("shared/a.md"), true);
  assert.equal(denied.sees("gated/x.md"), false, "a row token that does not apply to the member is dropped");
  snapshot.members[0].rowNames = ["@#rowtoken2"];
  const allowed = prefilterForReader(snapshot, reader);
  assert.equal(allowed.sees("gated/x.md"), true);
});

test("meaning storage keeps packed bits and bytes, scans closest candidates, and never loads raw vectors", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# Lantern\nlantern plan for the porch\n" });
  await w.addNote(2, { path: "shared/b.md", body: "# Banana\nbanana bread recipe\n" });
  await w.ss("ss.sync");
  const columns = w.ssRows("PRAGMA table_info(ss_meaning_passages)").map((row) => row.name);
  assert.ok(!columns.includes("vector"));
  assert.deepEqual(columns.filter((name) => ["bits", "q", "scale", "refused"].includes(name)).sort(), ["bits", "q", "refused", "scale"]);
  const stored = w.ssRows("SELECT length(bits) AS bits, length(q) AS q, scale FROM ss_meaning_passages WHERE row_id = 'r1'");
  assert.equal(stored.length, 1);
  assert.equal(stored[0].bits, 128);
  assert.equal(stored[0].q, 1024);
  const answer = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST })).body;
  assert.equal(answer.served, true, JSON.stringify(answer));
  assert.equal(answer.matches[0].path, "shared/a.md");
  assert.ok(answer.matches[0].score > MEANING_MIN_SCORE);
});

test("meaning search over more than 400 passages scans packed signs and answers the closest authorized matches", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 420; n += 1) await w.addNote(n, { path: `shared/n-${String(n).padStart(3, "0")}.md`, body: n === 400 ? "# Lantern\nlantern special\n" : `# Note ${n}\nplain body ${n}\n` });
  await w.ss("ss.sync", { embed: false });
  await w.search.embedPending(1000);
  assert.equal(w.search.pendingEmbeddings(), 0);
  const answer = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST })).body;
  assert.equal(answer.served, true, JSON.stringify(answer));
  assert.ok(answer.matches.length > 0 && answer.matches.length <= 50);
  assert.equal(answer.matches[0].path, "shared/n-400.md");
});

test("meaning crowded top 50 by an authorized-hidden candidate answers busy, never a shortened complete list", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 60; n += 1) await w.addNote(n, { path: `shared/n-${String(n).padStart(2, "0")}.md`, body: `# Lantern\nlantern note ${n}\n` });
  await w.ss("ss.sync");
  let rejected = null;
  const real = w.search.workspace.bind(w.search);
  w.search.workspace = async (workspaceId, op, fields = {}) => {
    if (op === "ws.search.authorize") {
      const list = fields.candidates ?? [];
      if (rejected === null && list.length > 0) rejected = list[0].path;
      const encrypted = [];
      const authorized = list.map((candidate, index) => ({ ...candidate, index })).filter((entry) => entry.path !== rejected);
      return { served: true, authorized, encrypted };
    }
    return real(workspaceId, op, fields);
  };
  const answer = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST })).body;
  assert.equal(answer.busy, true, JSON.stringify(answer));
  assert.equal(answer.error, SEARCH_BUSY_MESSAGE);
});

test("alarm backs off on no-progress embedding and workspace failures instead of hot-looping", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# A\nlantern\n" });
  await w.ss("ss.sync", { embed: false });
  w.search.setMeta("workspaceId", "ws-1");
  w.search.env.AI = undefined;
  w.alarms.length = 0;
  await w.search.alarm();
  assert.equal(w.alarms.length, 1);
  assert.equal(w.alarms[0], 1_000_000 + 30_000);
  await w.search.alarm();
  assert.equal(w.alarms[1], 1_000_000 + 60_000);
  await w.search.alarm();
  assert.equal(w.alarms[2], 1_000_000 + 120_000);

  const broken = world(t);
  await broken.addNote(1, { path: "shared/a.md", body: "# A\nlantern\n" });
  broken.search.ensure();
  broken.search.setMeta("workspaceId", "ws-1");
  broken.search.workspace = async () => {
    throw new Error("workspace store unavailable");
  };
  broken.alarms.length = 0;
  await broken.search.alarm();
  assert.equal(broken.alarms.length, 1);
  assert.equal(broken.alarms[0], 1_000_000 + 30_000);
});

test("a passage the model refuses every way is marked refused and never blocks the workspace", async (t) => {
  const ai = {
    run: async (_model, { text }) => {
      if (text.some((part) => String(part).includes("badword"))) throw new Error("3030: invalid input");
      return { data: text.map(vectorFor) };
    },
  };
  const w = world(t, { ai });
  await w.addNote(1, { path: "shared/good.md", body: "# Good\nlantern plan\n" });
  await w.addNote(2, { path: "shared/bad.md", body: "# Bad\nbadword lantern plan\n" });
  await w.ss("ss.sync", { embed: false });
  const result = await w.search.embedPending(256);
  assert.equal(result.refused, 1);
  assert.equal(result.pending, 0);
  assert.equal(w.search.pendingEmbeddings(), 0);
  const answer = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST })).body;
  assert.equal(answer.served, true, JSON.stringify(answer));
  assert.deepEqual(answer.matches.map((match) => match.path), ["shared/good.md"]);
});

test("routed word scans a bounded number of ranked pages and fails busy when hidden rows fill the scan cap", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 805; n += 1) await w.addNote(n, { path: `projects/h-${String(n).padStart(3, "0")}.md`, body: "# needle\nneedle needle\n" });
  await w.addNote(900, { path: "shared/z.md", body: "# Z\nneedle with a longer weaker body that ranks below the hidden title matches\n" });
  await w.ss("ss.sync", { embed: false });
  let queries = 0;
  const realExec = w.search.sql.exec.bind(w.search.sql);
  w.search.sql.exec = (...args) => {
    if (/FROM ss_word_team\b/.test(String(args[0]))) queries += 1;
    return realExec(...args);
  };
  const answer = (await w.ss("ss.word", { query: "needle", reader: GUEST })).body;
  assert.equal(answer.busy, true, JSON.stringify(answer));
  assert.equal(answer.error, SEARCH_BUSY_MESSAGE);
  assert.ok(queries <= 3 * WORD_SCAN_PAGES, `ranked word queries must stay bounded, got ${queries}`);
});

test("a large pending embedding backfill is never awaited inside a routed meaning request", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/base.md", body: "# Base\nplain\n" });
  await w.ss("ss.sync");
  await w.search.embedPending(256);
  assert.equal(w.search.pendingEmbeddings(), 0);
  for (let n = 2; n <= 41; n += 1) await w.addNote(n, { path: `shared/n-${String(n).padStart(2, "0")}.md`, body: `# L\nlantern note ${n}\n` });
  const before = w.aiCalls.length;
  w.alarms.length = 0;
  const answer = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST })).body;
  assert.equal(w.aiCalls.length, before, "no model call inside the request while a backfill is pending");
  assert.equal(answer.busy, true, JSON.stringify(answer));
  assert.equal(answer.reason, "meaning_unavailable");
  assert.ok(w.alarms.length >= 1, "the alarm is armed to continue the backfill");
});

test("after a verified wipe the SearchStore refuses to re-sync or serve deleted workspace data", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# A\nneedle\n" });
  await w.ss("ss.sync");
  assert.deepEqual((await w.ss("ss.wipe")).body, { wiped: true, empty: true });
  assert.equal(w.ssRows("SELECT COUNT(*) AS n FROM ss_word_team")[0].n, 0);
  assert.equal(w.ssRows("SELECT COUNT(*) AS n FROM ss_word_private")[0].n, 0);
  const sync = (await w.ss("ss.sync")).body;
  assert.equal(sync.served, false);
  assert.equal(sync.wiped, true);
  const grep = (await w.ss("ss.grep", { pattern: "needle", reader: GUEST })).body;
  assert.equal(grep.busy, true);
  assert.equal(w.ssRows("SELECT COUNT(*) AS n FROM ss_notes")[0].n, 0);
});

test("an alarm queued behind a workspace wipe cannot repopulate the deleted search copy", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# A\nneedle\n" });
  assert.equal((await w.ss("ss.word", { query: "needle", reader: GUEST })).body.served, true);
  // Queue the same exclusive work as ss.wipe, then run the alarm before the wipe has the lock.
  const wipe = w.search.exclusive(() => w.search.wipe());
  const alarm = w.search.alarm();
  assert.deepEqual(await wipe, { wiped: true, empty: true });
  await alarm;
  assert.equal(w.search.isEmpty(), true);
  assert.equal(w.search.meta("wiped"), "1");
});

test("indexed grep finds whole literals spanning the overlap of two search chunks", async (t) => {
  const w = world(t);
  const pattern = "abcdefghijklmnopqrstuvwx";
  await w.addNote(1, { path: "shared/boundary.md", body: " ".repeat(512 * 1024 - 12) + pattern });
  const routed = (await w.ss("ss.grep", { pattern, caseSensitive: true, reader: GUEST })).body;
  assert.deepEqual(routed.notes.map((item) => item.path), ["shared/boundary.md"]);
  const shadow = (await w.ss("ss.shadow", { mode: "grep", query: pattern, reader: GUEST })).body;
  assert.deepEqual(shadow.results.map((item) => item.path), ["shared/boundary.md"]);
});

test("a rollback retires an already scheduled search alarm without touching the workspace", async (t) => {
  const w = world(t);
  w.search.ensure();
  w.search.setMeta("workspaceId", "ws-1");
  w.search.env = {};
  let calls = 0;
  w.search.workspace = async () => { calls += 1; throw new Error("outbox disabled"); };
  await w.search.alarm();
  assert.equal(calls, 0);
  assert.equal(w.alarms.length, 0);
});

test("the new store ranks word hits as the old one does: by folder names, and logs after the notes", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/reading-group/luke/untitled.md", body: "# Untitled\nA shepherd.\n" });
  await w.addNote(2, { path: "shared/rota.md", body: "# Rota\nLuke missed the reading for his group.\n" });
  for (let n = 10; n < 70; n += 1) await w.addNote(n, { path: `shared/retired/run-${n}.md`, body: "# Harbour plan\nharbour plan harbour plan\n" });
  await w.addNote(3, { path: "shared/quay.md", body: "# Quay\nWe agreed the plan for the harbour after a long talk about boats and money.\n" });
  const client = workspaceClient(w.gatewayEnv, "ws-1");
  while ((await client.searchBuild()).waiting > 0);
  const rules = parsedRules(GUEST_RULES);
  for (const query of ["reading group luke", "harbour plan", "shepherd", "harbour plan zeppelin"]) {
    const old = await objectSearchAnswer({ objectSearch: client }, "team", rules.rules, rules.overrides, query, "", { set() {} });
    const now = (await w.ss("ss.word", { query, reader: GUEST })).body;
    assert.deepEqual(now.hits.map((hit) => hit.key), old.hits.map((hit) => hit.key), query);
  }
  const first = async (query) => (await w.ss("ss.word", { query, reader: GUEST })).body.hits[0]?.key;
  assert.equal(await first("reading group luke"), "shared/reading-group/luke/untitled.md");
  assert.equal(await first("harbour plan"), "shared/quay.md");
  // Moved, it answers to its new folders alone.
  await w.addNote(1, { path: "shared/supper-club/luke/untitled.md", body: "# Untitled\nA shepherd.\n" });
  assert.equal(await first("supper club luke"), "shared/supper-club/luke/untitled.md");
  assert.ok(!(await w.ss("ss.word", { query: "reading group luke", reader: GUEST })).body.hits.some((hit) => hit.key.includes("supper-club")));
});

test("a copy made before it held folder names is given them from the alarm, and answers meanwhile", async (t) => {
  const w = world(t);
  const last = "shared/reading-group/luke/untitled.md";
  for (let n = 1; n <= 130; n += 1) await w.addNote(n, { path: `shared/quay/boat-${n}.md`, body: `# Boat ${n}\nMoored.\n` });
  await w.addNote(131, { path: "private/reading-group/luke/secret.md", body: "# Untitled\nA shepherd alone.\n" });
  // Rows are walked by id, so this is the last one.
  await w.addNote(999, { path: last, body: "# Untitled\nA shepherd.\n" });
  await w.addNote(998, { path: "shared/long/a.md", body: `# Long\n${"tide ".repeat(120_000)}\n` });
  await w.addNote(997, { path: "shared/long/b.md", body: `# Long\n${"tide ".repeat(120_000)}\n` });
  const keys = async (query) => (await w.ss("ss.word", { query, reader: GUEST })).body.hits.map((hit) => hit.key);
  assert.deepEqual(await keys("reading luke"), [last]);
  const index = () => ["team", "private"].map((tier) => w.ssRows(`SELECT path, ord, title, headings, body FROM ss_word_${tier} ORDER BY path, ord`));
  const whole = index();
  assert.ok(whole[1].some((row) => row.path.startsWith("private/")) && !whole[0].some((row) => row.path.startsWith("private/")));
  for (const tier of ["team", "private"]) w.search.sql.exec(`UPDATE ss_word_${tier} SET headings = 'untitled' WHERE ord = 0`);
  w.search.sql.exec("DELETE FROM ss_meta WHERE name = 'word_names'");
  w.alarms.length = 0;
  assert.deepEqual(await keys("reading luke"), []);
  assert.ok(w.alarms.length > 0, "a word search of an unnamed copy arms the alarm");
  assert.deepEqual(await keys("shepherd"), [last], "served meanwhile, never busy");
  const named = () => w.ssRows("SELECT value FROM ss_meta WHERE name = 'word_names'").length === 1;
  let slices = 0;
  for (; !named() && slices < 20; slices += 1) await w.search.alarm();
  // 100 notes, then the rest up to the first long one, then the second, then the last note.
  assert.equal(slices, 4);
  assert.deepEqual(await keys("reading luke"), [last]);
  assert.deepEqual(index(), whole, "each note once, in its own tier's table, as a new copy has it");
});

test("a note that cannot be named keeps the words it had, and the rest are named", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/quay/one.md", body: "# One\nlantern\n" });
  await w.addNote(2, { path: "shared/quay/two.md", body: "# Two\nbanana\n" });
  const keys = async (query) => (await w.ss("ss.word", { query, reader: GUEST })).body.hits.map((hit) => hit.key);
  assert.deepEqual(await keys("lantern"), ["shared/quay/one.md"]);
  w.search.sql.exec("UPDATE ss_word_team SET headings = 'x'");
  w.search.sql.exec("DELETE FROM ss_meta WHERE name = 'word_names'");
  const { sql } = w.search;
  w.search.sql = {
    exec: (query, ...bound) => {
      if (query.startsWith("INSERT INTO ss_word_team") && bound[0] === "shared/quay/one.md") throw new Error("disk");
      return sql.exec(query, ...bound);
    },
  };
  await w.search.alarm();
  w.search.sql = sql;
  assert.deepEqual(await keys("lantern"), ["shared/quay/one.md"]);
  assert.deepEqual(await keys("quay banana"), ["shared/quay/two.md"]);
});

test("a filling workspace embeds one short pass per alarm, its groups side by side, and keeps what a failed pass got", async (t) => {
  const calls = [];
  let open = 0;
  let most = 0;
  let down = false;
  const ai = {
    run: async (_model, { text }) => {
      const call = calls.push(text.length);
      most = Math.max(most, (open += 1));
      await new Promise((done) => setImmediate(done));
      open -= 1;
      if (down && call === 2) throw new Error("model down");
      return { data: text.map(vectorFor) };
    },
  };
  const w = world(t, { ai });
  for (let n = 1; n <= 300; n += 1) await w.addNote(n, { path: `shared/n-${n}.md`, body: `# Note ${n}\nplain ${n}\n` });
  await w.ss("ss.sync", { embed: false });
  w.search.setMeta("workspaceId", "ws-1");
  assert.equal(w.search.pendingEmbeddings(), 300);
  down = true;
  await w.search.alarm();
  assert.deepEqual([calls, most], [[32, 32, 32, 32], 4], "one pass, four calls at once");
  assert.equal(w.search.pendingEmbeddings(), 300 - 3 * 32, "the group that failed waits, the others are kept");
  down = false;
  for (let pass = 0; pass < 2; pass += 1) await w.search.alarm();
  assert.equal(w.search.pendingEmbeddings(), 0);
  assert.equal(calls.reduce((sum, each) => sum + each, 0), 300 + 32, "no passage is embedded twice");
});

test("a refused passage is settled in the pass that meets it, though another group's call fails", async (t) => {
  let alone = 0;
  const ai = {
    run: async (_model, { text }) => {
      const words = text.join(" ");
      if (words.includes("outage")) throw new Error("model down");
      if (words.includes("badword")) throw new Error("3030: invalid input");
      if (text.length === 1) alone += 1;
      return { data: text.map(vectorFor) };
    },
  };
  const w = world(t, { ai });
  const word = { 1: "badword", 40: "outage" };
  for (let n = 1; n <= 64; n += 1) await w.addNote(n + 100, { path: `shared/n-${n}.md`, body: `# Note ${n}\n${word[n] ?? "plain"}\n` });
  await w.ss("ss.sync", { embed: false });
  const first = await w.search.embedPending();
  assert.deepEqual([first.refused, first.embedded, first.pending, first.failure], [1, 31, 32, "model"]);
  alone = 0;
  assert.equal((await w.search.embedPending()).failure, "model");
  assert.equal(alone, 0, "nothing is read one by one twice");
});

test("activity coalesces on the live SearchStore alarm and indexes an edit without another search", async (t) => {
  const w = world(t);
  assert.deepEqual(await w.split().freshen(), { scheduled: false }, "no first build on a write");
  await w.addNote(1);
  await w.ss("ss.word", { query: "hello", reader: GUEST });
  await w.search.alarm();
  w.alarms.length = 0;
  await w.addNote(2, { path: "shared/lantern.md", body: "# Lantern" });
  assert.deepEqual(await w.split().freshen(), { scheduled: true });
  assert.deepEqual(await w.split().freshen(), { scheduled: true });
  assert.deepEqual(w.alarms, [Date.now() + 300_000]);
  await w.search.alarm();
  assert.ok(w.aiCalls.flat().some(text => text.includes("Lantern")));
  assert.equal(w.search.pendingEmbeddings(), 0);
  await w.ss("ss.wipe");
  assert.deepEqual(await w.split().freshen(), { scheduled: false });
});

test("a refresh never delays search catch-up and refuses rollback, an unavailable alarm and shadow alone", async (t) => {
  const w = world(t);
  await w.ss("ss.word", { query: "hello", reader: GUEST });
  w.alarms.splice(0, w.alarms.length, Date.now() + 900);
  assert.deepEqual(await w.split().freshen(), { scheduled: true });
  assert.deepEqual(w.alarms, [Date.now() + 900]);
  w.alarms.length = 0;
  w.search.env.CONTEXT_SEARCH_SPLIT_ROLLBACK = "on";
  assert.deepEqual(await w.split().freshen(), { scheduled: false });
  w.search.env.CONTEXT_SEARCH_SPLIT_ROLLBACK = "off";
  w.search.env.CONTEXT_SEARCH_SPLIT_SERVE = "off";
  assert.deepEqual(await w.split().freshen(), { scheduled: false });
  w.search.env.CONTEXT_SEARCH_SPLIT_SERVE = "on";
  w.search.state.storage.setAlarm = async () => { throw new Error("unavailable"); };
  assert.deepEqual(await w.split().freshen(), { scheduled: false });
  assert.deepEqual(w.alarms, []);
});

test("the activity stamp carries only an acknowledged alarm for this workspace, with no reader or paths", async () => {
  const { attachChangeReporters } = await import("../src/controlPlane/changeReporters.js");
  const { createReportingMethods } = await import("../src/controlPlane/reporting.js");
  const posts = [];
  const control = createReportingMethods({ post: async (url, body) => posts.push([url, body]) });
  const reading = { workspaceId: "ws-1", home: "object", behind: false };
  for (const [changes, scheduled] of [
    [{}, true],
    [{ searchRollback: true }, false],
    [{ meaningOn: false }, false],
    [{ objectReading: { ...reading, behind: true } }, false],
    [{ objectReading: { ...reading, workspaceId: "elsewhere" } }, false],
    [{ searchSplit: { freshen: async () => ({ scheduled: "true" }) } }, false],
    [{ searchSplit: { freshen: async () => { throw new Error("refused"); } } }, false],
  ]) {
    let sent;
    const store = { objectReading: reading, meaningOn: true, defer: p => { sent = p; },
      searchSplit: { freshen: async () => ({ scheduled: true }) }, ...changes };
    attachChangeReporters(store, "ws-1", control);
    store.reportActivity(false);
    await sent;
    assert.deepEqual(posts.pop(), ["/gateway/activity", { workspaceId: "ws-1", teamVisible: false, ...(scheduled ? { searchScheduled: true } : {}) }]);
  }
});
