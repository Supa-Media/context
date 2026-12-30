// SUPA-461 search routing, permission checks, paging, rollback and parity.
import { test } from "node:test";
import assert from "node:assert/strict";

import { durableSqlite } from "./durableSqlite.mjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { HOMES, workspaceClient } from "../src/workspaceStore/api.js";
import { SEARCH_BUSY_MESSAGE, searchOutboxMode } from "../src/workspaceStore/searchOutbox.js";
import { parsedRules } from "../src/workspaceStore/serve.js";
import { SearchStore, searchShadowOn } from "../src/searchStore.js";
import { searchRollbackOn, searchServeConfigured, searchServeCover, searchServeOn, searchStoreServing } from "../src/searchSplitFlags.js";
import { searchStoreClient } from "../src/searchStoreClient.js";
import { objectSearchAnswer } from "../src/search/objectSearch.js";
import { prefilterForReader } from "../src/searchStoreParts.js";
import { ACCESS_HOMES } from "../src/workspaceStore/access.js";
import { SEARCH_NODES } from "../src/search/config/nodes.js";
import { rankMeaningMatches } from "../src/search/meaning/project.js";
import { objectFirstGrep } from "../src/store/objectLookup.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";
import { toolGrepNotes } from "../src/tools/grepNotes.js";
import { toolSearchNotes } from "../src/tools/search.js";
import { toolSearchEmail } from "../src/tools/emailRead.js";
import { meaningMatches, withMeaning } from "../src/search/meaning/serve.js";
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
const ENCRYPTED_BODY = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n{\"v\":1}\n```\n";
const GUEST = { scope: "team", groups: [], audience: "guest" };

function vectorFor(text) {
  const value = new Array(1024).fill(0.01);
  const words = String(text).toLowerCase();
  if (words.includes("lantern")) value[0] = 10;
  if (words.includes("banana")) value[1] = 10;
  if (words.includes("needle")) value[2] = 10;
  if (words.includes("freshword")) value[3] = 10;
  return value;
}
const AI = { run: async (_model, { text }) => ({ data: text.map(vectorFor) }) };

function makeState(disk) {
  return {
    id: { toString: () => "object-id" },
    storage: {
      sql: disk.sql,
      transactionSync: disk.transact,
      getAlarm: async () => null,
      setAlarm: async () => {},
      deleteAlarm: async () => {},
      sync: async () => {},
    },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
    waitUntil() {},
  };
}

function world(t, { serve = "on", shadow = false, outboxMode = "on", grepIndex = "off" } = {}) {
  t.mock.method(Date, "now", () => 1_000_000);
  const wsDisk = durableSqlite();
  const wsHeld = new WorkspaceStore(makeState(wsDisk), { CONTEXT_SEARCH_OUTBOX: outboxMode, CONTEXT_GREP_INDEX: grepIndex, ...(serve !== null ? { CONTEXT_SEARCH_SPLIT_SERVE: serve } : {}), AI });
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
  const wsNamespace = {
    idFromName: (name) => name,
    get: () => ({ fetch: (request) => wsHeld.fetch(request) }),
  };
  const ssDisk = durableSqlite();
  const ssEnv = {
    CONTEXT_SEARCH_OUTBOX: outboxMode,
    ...(shadow ? { CONTEXT_SEARCH_SPLIT_SHADOW: "on" } : {}),
    ...(serve !== null ? { CONTEXT_SEARCH_SPLIT_SERVE: serve } : {}),
    WORKSPACE_STORE: wsNamespace,
    AI,
  };
  const search = new SearchStore(makeState(ssDisk), ssEnv);
  const ssNamespace = {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: (request) => {
        if (name !== "search:ws-1") return Promise.resolve(Response.json({ error: "bad_request" }, { status: 400 }));
        return search.fetch(request);
      },
    }),
  };
  const gatewayEnv = {
    WORKSPACE_STORE: wsNamespace,
    SEARCH_STORE: ssNamespace,
    AI,
    CONTEXT_SEARCH_OUTBOX: outboxMode,
    ...(serve !== null ? { CONTEXT_SEARCH_SPLIT_SERVE: serve } : {}),
  };
  const ss = async (op, fields = {}) => {
    const response = await search.fetch(
      new Request("https://search-store.internal/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, workspaceId: "ws-1", ...fields }) }),
    );
    return { status: response.status, body: await response.json() };
  };
  const wsCall = async (op, fields = {}) => {
    const response = await wsHeld.fetch(
      new Request("https://workspace-store.internal/", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
        body: JSON.stringify({ workspaceId: "ws-1", ...fields }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const rowsOf = (disk, sql) => disk.sql.exec(sql).toArray();
  const split = (reader = GUEST) => searchStoreClient(gatewayEnv, "ws-1", reader);
  return { wsHeld, ws, search, addNote, ss, wsCall, gatewayEnv, split, wsRows: (sql) => rowsOf(wsDisk, sql), ssRows: (sql) => rowsOf(ssDisk, sql) };
}

test("routing flags are off by default, cover named workspaces, and SearchStore serving ops fail closed busy when off", async (t) => {
  assert.equal(searchServeOn({}, { workspaceSlug: "supa" }), false);
  assert.equal(searchServeOn({ CONTEXT_SEARCH_SPLIT_SERVE: "off" }, { workspaceSlug: "supa" }), false);
  assert.equal(searchServeOn({ CONTEXT_SEARCH_SPLIT_SERVE: "@supa,@alice" }, { workspaceSlug: "supa" }), true);
  assert.equal(searchServeOn({ CONTEXT_SEARCH_SPLIT_SERVE: "@supa,@alice" }, { workspaceSlug: "alice" }), true);
  assert.equal(searchServeOn({ CONTEXT_SEARCH_SPLIT_SERVE: "@supa,@alice" }, { workspaceSlug: "bob" }), false);
  assert.equal(searchServeOn({ CONTEXT_SEARCH_SPLIT_SERVE: "on" }, { workspaceSlug: "bob" }), true);
  assert.equal(searchServeCover({ CONTEXT_SEARCH_SPLIT_SERVE: "on" }, null), true);
  assert.equal(searchRollbackOn({}), false);
  assert.equal(searchRollbackOn({ CONTEXT_SEARCH_SPLIT_ROLLBACK: "on" }), true);
  assert.equal(searchShadowOn({ CONTEXT_SEARCH_SPLIT_SHADOW: "on", CONTEXT_SEARCH_OUTBOX: "on" }), true);
  assert.equal(searchServeConfigured({ CONTEXT_SEARCH_SPLIT_SERVE: "on" }), true);
  assert.equal(searchStoreServing({ CONTEXT_SEARCH_SPLIT_SERVE: "on" }), true);
  assert.equal(searchOutboxMode({ CONTEXT_SEARCH_SPLIT_SERVE: "on" }), "on");
  assert.equal(searchOutboxMode({ CONTEXT_SEARCH_SPLIT_SERVE: "off" }), "off");
  assert.equal(searchOutboxMode({}), "off");

  const w = world(t, { serve: null });
  await w.addNote(1, { path: "shared/a.md", body: "needle" });
  for (const op of ["ss.grep", "ss.word", "ss.meaning"]) {
    const answer = (await w.ss(op, { pattern: "needle", query: "needle", vector: vectorFor("needle"), reader: GUEST })).body;
    assert.equal(answer.served, false, op);
    assert.equal(answer.busy, true, op);
    assert.equal(answer.error, SEARCH_BUSY_MESSAGE, op);
  }
});

test("routed grep serves only authorized notes, counts visible encrypted notes, hides hidden notes and cursors", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# A\nneedle first\nplain line\nneedle again\n" });
  await w.addNote(2, { path: "shared/b.md", body: "# B\nneedle in b\n" });
  await w.addNote(3, { path: "private/p.md", body: "# P\nneedle hidden\n" });
  await w.addNote(4, { path: "shared/enc.md", body: ENCRYPTED_BODY });
  await w.addNote(5, { path: "private/enc.md", body: ENCRYPTED_BODY });

  const answer = (await w.ss("ss.grep", { pattern: "needle", reader: GUEST })).body;
  assert.equal(answer.served, true);
  assert.equal(answer.busy, false);
  assert.equal(answer.indexed, true);
  assert.deepEqual(answer.notes.map((note) => note.path), ["shared/a.md", "shared/b.md"]);
  assert.deepEqual(answer.notes[0].found, [
    { line: 2, text: "needle first" },
    { line: 4, text: "needle again" },
  ]);
  assert.equal(answer.encrypted, 1, "only the visible encrypted note is counted");
  assert.equal(answer.cursor, null);
  assert.ok(!JSON.stringify(answer).includes("private/"), "no private path, line or count leaks");

  // Paging cursor is always the last authorized path, never a hidden note between pages.
  const page1 = (await w.ss("ss.grep", { pattern: "needle", limit: 1, reader: GUEST })).body;
  assert.deepEqual(page1.notes.map((note) => note.path), ["shared/a.md"]);
  assert.equal(page1.cursor, "shared/a.md");
  assert.ok(!JSON.stringify(page1).includes("private/"));
  const page2 = (await w.ss("ss.grep", { pattern: "needle", limit: 1, cursor: page1.cursor, reader: GUEST })).body;
  assert.deepEqual(page2.notes.map((note) => note.path), ["shared/b.md"]);
  const hid = (await w.ss("ss.grep", { pattern: "hidden", reader: GUEST })).body;
  assert.equal(hid.served, true);
  assert.deepEqual(hid.notes, []);
  assert.equal(hid.cursor, null);
});

test("routed grep busy is never no matches and never a hidden cursor when authorize fails or budget is spent", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "needle visible" });
  const real = w.search.workspace.bind(w.search);
  w.search.workspace = async (workspaceId, op, fields) => {
    if (op === "ws.search.authorize") return { served: false, behind: true };
    return await real(workspaceId, op, fields);
  };
  const answer = (await w.ss("ss.grep", { pattern: "needle", reader: GUEST })).body;
  assert.equal(answer.served, false);
  assert.equal(answer.busy, true);
  assert.equal(answer.error, SEARCH_BUSY_MESSAGE);
  assert.deepEqual(answer.notes ?? [], []);
  assert.equal(answer.cursor, null);

  for (let n = 10; n < 460; n += 1) await w.addNote(n, { path: `shared/n-${String(n).padStart(3, "0")}.md`, body: "needle hidden" });
  w.search.workspace = async (workspaceId, op, fields) => {
    if (op === "ws.search.authorize") return { served: true, authorized: [], encrypted: [] };
    return await real(workspaceId, op, fields);
  };
  const spent = (await w.ss("ss.grep", { pattern: "needle", reader: GUEST })).body;
  assert.equal(spent.busy, true);
  assert.equal(spent.error, SEARCH_BUSY_MESSAGE);
  assert.deepEqual(spent.notes ?? [], []);
  assert.equal(spent.cursor, null);
});

test("routed word search pre-filters before the row cap: hidden notes do not crowd visible hits, counts or page", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 250; n += 1) await w.addNote(n, { path: `projects/h-${String(n).padStart(3, "0")}.md`, body: "needle hidden note" });
  await w.addNote(501, { path: "shared/a.md", body: "# A\nneedle visible a\n" });
  await w.addNote(502, { path: "shared/b.md", body: "# B\nneedle visible b\n" });
  await w.addNote(503, { path: "shared/c.md", body: "# C\nneedle visible c\n" });
  await w.addNote(504, { path: "private/p.md", body: "# P\nneedle private\n" });
  const answer = (await w.ss("ss.word", { query: "needle", reader: GUEST })).body;
  assert.equal(answer.served, true);
  assert.equal(answer.busy, false);
  assert.deepEqual(answer.hits.map((hit) => hit.key).sort(), ["shared/a.md", "shared/b.md", "shared/c.md"]);
  assert.equal(answer.matchCount, 3);
  assert.equal(answer.matchCountIsFloor, false);
  assert.ok(!JSON.stringify(answer).includes("projects/h-"));
  assert.ok(!JSON.stringify(answer).includes("private/"));
  assert.ok(answer.hits.every((hit) => Array.isArray(hit.snippets) && hit.snippets.length >= 1));
});

test("routed word and meaning answer busy when bounded authorize rounds find no visible row", async (t) => {
  const w = world(t);
  for (let n = 1; n <= 450; n += 1) await w.addNote(n, { path: `shared/n-${String(n).padStart(3, "0")}.md`, body: "# N\nneedle lantern hidden\n" });
  const real = w.search.workspace.bind(w.search);
  w.search.workspace = async (workspaceId, op, fields) => {
    if (op === "ws.search.authorize") return { served: true, authorized: [], encrypted: [] };
    return await real(workspaceId, op, fields);
  };
  const word = (await w.ss("ss.word", { query: "needle", reader: GUEST })).body;
  assert.equal(word.busy, true, "word busy, never no matches");
  assert.equal(word.error, SEARCH_BUSY_MESSAGE);
  assert.deepEqual(word.results ?? [], []);
  const meaning = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST })).body;
  assert.equal(meaning.busy, true, "meaning busy, never no matches");
  assert.equal(meaning.error, SEARCH_BUSY_MESSAGE);
  assert.deepEqual(meaning.results ?? [], []);
});

test("routed meaning returns only authorized matches with snippets, and fails closed as busy on authorize failure", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# Lantern\nlantern plan for the porch\n" });
  await w.addNote(2, { path: "shared/b.md", body: "# Banana\nbanana bread recipe\n" });
  await w.addNote(3, { path: "private/p.md", body: "# Private lantern\nlantern secret\n" });
  const answer = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST, chars: 120 })).body;
  assert.equal(answer.served, true);
  assert.equal(answer.busy, false);
  assert.ok(answer.matches.length >= 1);
  assert.equal(answer.matches[0].path, "shared/a.md");
  assert.ok(answer.matches.every((match) => match.path.startsWith("shared/")));
  assert.equal(answer.matches[0].snippet.title, "Lantern");
  assert.ok(answer.matches[0].snippet.snippets.length >= 1);
  assert.ok(answer.matches[0].score > MEANING_MIN_SCORE);
  assert.ok(!JSON.stringify(answer).includes("private/"));
  assert.ok(!JSON.stringify(answer).includes("secret"));

  const real = w.search.workspace.bind(w.search);
  w.search.workspace = async (workspaceId, op, fields) => {
    if (op === "ws.search.authorize") return { served: false, reason: "no_rules" };
    return await real(workspaceId, op, fields);
  };
  const busy = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST })).body;
  assert.equal(busy.served, false);
  assert.equal(busy.busy, true);
  assert.equal(busy.error, SEARCH_BUSY_MESSAGE);
  assert.deepEqual(busy.matches ?? [], []);
});

test("save followed at once by a routed search finds the new note (head taken at request start, catch up, query, authorize)", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# A\nneedle existing\n" });
  assert.equal((await w.ss("ss.grep", { pattern: "needle", reader: GUEST })).body.notes.length, 1);
  // The note is saved after the first sync and searched before any explicit sync call.
  await w.addNote(2, { path: "shared/fresh.md", body: "# Fresh\nfreshword needle lantern\n" });
  const grep = (await w.ss("ss.grep", { pattern: "freshword", reader: GUEST })).body;
  assert.equal(grep.served, true);
  assert.deepEqual(grep.notes.map((note) => note.path), ["shared/fresh.md"]);
  const word = (await w.ss("ss.word", { query: "freshword", reader: GUEST })).body;
  assert.equal(word.served, true);
  assert.deepEqual(word.hits.map((hit) => hit.key), ["shared/fresh.md"]);
  const meaning = (await w.ss("ss.meaning", { vector: vectorFor("freshword"), reader: GUEST })).body;
  assert.equal(meaning.served, true);
  assert.equal(meaning.matches[0].path, "shared/fresh.md");
});

test("routed searches via the gateway tools: word + meaning merge, meaning-only busy keeps word results, word busy is an error", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# Lantern\nneedle lantern plan\n" });
  await w.addNote(2, { path: "private/p.md", body: "# Private\nneedle lantern secret\n" });
  const split = w.split(GUEST);
  const rules = parsedRules(GUEST_RULES);
  const base = withPrivacyAuthority(withServedTree({ async list() { return { objects: [], truncated: false }; }, async get() { return null; } }), { rules: GUEST_RULES });
  const store = { ...base, objectSearch: {}, searchSplit: split, meaningOn: true, ai: AI };
  const out = (await toolSearchNotes(store, "team", rules.rules, rules.overrides, "lantern")).content.map((part) => part.text).join("\n");
  assert.match(out, /shared\/a\.md/, out);
  assert.doesNotMatch(out, /private\/p\.md|secret/, out);
  assert.doesNotMatch(out, /meaning matches are missing/, out);

  // Meaning busy while word results still come back: the word hit stays, and the answer says meaning is missing.
  const meaningBusyStore = {
    ...store,
    searchSplit: { ...split, meaning: async () => ({ served: false, busy: true, reason: "behind" }) },
  };
  const partial = await toolSearchNotes(meaningBusyStore, "team", rules.rules, rules.overrides, "needle");
  assert.notEqual(partial.isError, true);
  const partialText = partial.content.map((part) => part.text).join("\n");
  assert.match(partialText, /shared\/a\.md/, partialText);
  assert.match(partialText, /meaning matches are missing/, partialText);
  assert.doesNotMatch(partialText, /private\/p\.md|secret/, partialText);

  // Meaning-only busy with no word hit: says it could not search, never "(no matches)".
  const none = await toolSearchNotes(meaningBusyStore, "team", rules.rules, rules.overrides, "zanzibar");
  assert.equal(none.isError, true);
  const noneText = none.content.map((part) => part.text).join("\n");
  assert.match(noneText, /catching up/, noneText);
  assert.doesNotMatch(noneText, /no matches/i, noneText);

  // Word busy: an error, never an empty "no matches" and never the scan/qet fallback.
  let reads = 0;
  const wordBusyStore = {
    ...store,
    get: async () => ((reads += 1), null),
    searchSplit: { ...split, word: async () => ({ served: false, busy: true, reason: "behind" }) },
  };
  const busy = await toolSearchNotes(wordBusyStore, "team", rules.rules, rules.overrides, "needle");
  assert.equal(busy.isError, true);
  const busyText = busy.content.map((part) => part.text).join("\n");
  assert.match(busyText, new RegExp(SEARCH_BUSY_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), busyText);
  assert.doesNotMatch(busyText, /no matches/i, busyText);
  assert.equal(reads, 0, "no note-by-note fallback");
});

test("routed grep never falls back to reading notes one by one; busy is an error with the exact message", async (t) => {
  let wsGrepCalls = 0;
  const client = { grep: async () => ((wsGrepCalls += 1), { served: true, notes: [], indexed: true }) };
  const split = { grep: async () => ({ served: false, busy: true, reason: "behind" }) };
  const objectGrep = objectFirstGrep({ client, home: HOMES.OBJECT, scope: "team", names: [], workspaceId: "ws-1", split });
  const rules = parsedRules(GUEST_RULES);
  const store = withPrivacyAuthority(withServedTree({ async list() { return { objects: [], truncated: false }; }, async get() { return null; } }), { rules: GUEST_RULES });
  const result = await toolGrepNotes({ ...store, objectGrep }, "team", rules.rules, rules.overrides, { grep: "needle" });
  assert.equal(result.isError, true);
  const text = result.content.map((part) => part.text).join("\n");
  assert.match(text, /Search is catching up, so nothing was searched\. Try again in a few seconds\./);
  assert.doesNotMatch(text, /no lines match/i);
  assert.equal(wsGrepCalls, 0, "the old store is never asked and the gateway reads no notes");

  const served = objectFirstGrep({
    client,
    home: HOMES.OBJECT,
    scope: "team",
    names: [],
    workspaceId: "ws-1",
    split: { grep: async () => ({ served: true, busy: false, indexed: true, notes: [{ path: "shared/a.md", found: [{ line: 1, text: "needle" }] }], encrypted: 0, cursor: null }) },
  });
  const ok = await toolGrepNotes({ ...store, objectGrep: served }, "team", rules.rules, rules.overrides, { grep: "needle" });
  assert.notEqual(ok.isError, true);
  assert.match(ok.content[0].text, /shared\/a\.md/);
});

test("old WorkspaceStore and new SearchStore paths agree on reads, cursors, encrypted counts and writes", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# A\nneedle lantern first\nplain\nneedle again\n" });
  await w.addNote(2, { path: "shared/b.md", body: "# B\nneedle in b\n" });
  await w.addNote(3, { path: "shared/c.md", body: "# C\nneedle in c\n" });
  await w.addNote(4, { path: "projects/hidden.md", body: "# Hidden\nneedle hidden project\n" });
  await w.addNote(5, { path: "private/p.md", body: "# P\nneedle lantern hidden private\n" });
  await w.addNote(6, { path: "shared/enc.md", body: ENCRYPTED_BODY });
  const rules = parsedRules(GUEST_RULES);
  const wsClient = workspaceClient(w.gatewayEnv, "ws-1");
  const oldStore = { objectSearch: wsClient };

  // Word search: same visible paths and counts for the guest.
  const wordOld = await objectSearchAnswer(oldStore, "team", rules.rules, rules.overrides, "needle", "", { set() {} });
  const wordNew = (await w.ss("ss.word", { query: "needle", reader: GUEST })).body;
  assert.ok(wordOld && Array.isArray(wordOld.hits), "old word path served");
  assert.deepEqual(wordNew.hits.map((hit) => hit.key).sort(), wordOld.hits.map((hit) => hit.key).sort());
  assert.equal(wordNew.matchCount, wordOld.matchCount);
  assert.ok(!JSON.stringify(wordNew).includes("projects/") && !JSON.stringify(wordNew).includes("private/"));

  // Grep: same notes and matching lines, same cursor, and the same visible encrypted count.
  const grepOld = await wsClient.grep({ pattern: "needle", limit: 100, scope: "team", groups: [], audience: "guest" });
  const grepNew = (await w.ss("ss.grep", { pattern: "needle", limit: 100, reader: GUEST })).body;
  assert.equal(grepOld.served, true);
  assert.equal(grepNew.served, true);
  assert.deepEqual(grepNew.notes.map((note) => note.path), grepOld.notes.map((note) => note.path));
  assert.deepEqual(grepNew.notes.map((note) => note.found), grepOld.notes.map((note) => note.found));
  assert.equal(grepNew.cursor, grepOld.cursor);
  assert.equal(grepNew.encrypted, grepOld.encrypted);
  const grepOldPage = await wsClient.grep({ pattern: "needle", limit: 1, scope: "team", groups: [], audience: "guest" });
  const grepNewPage = (await w.ss("ss.grep", { pattern: "needle", limit: 1, reader: GUEST })).body;
  assert.deepEqual(grepNewPage.notes.map((note) => note.path), grepOldPage.notes.map((note) => note.path));
  assert.equal(grepNewPage.cursor, grepOldPage.cursor);

  // Meaning: the old object meaning index and SearchStore pick the same closest note for the same fingerprint.
  for (let pass = 0; pass < 3; pass += 1) {
    const built = await w.wsCall("ws.meaning.build");
    if (built.body?.served === true && (built.body.waiting ?? 0) === 0) break;
  }
  const oldMeaning = await wsClient.meaningQuery(vectorFor("lantern"), { tiers: ["team"], prefix: "" });
  const newMeaning = (await w.ss("ss.meaning", { vector: vectorFor("lantern"), reader: GUEST })).body;
  assert.equal(oldMeaning.served, true);
  assert.equal(newMeaning.served, true);
  const oldTop = rankMeaningMatches(oldMeaning.matches)[0]?.path;
  assert.equal(newMeaning.matches[0]?.path, oldTop);
  assert.ok(oldTop && oldTop.startsWith("shared/"), `expected a shared note, got ${oldTop}`);

  // A write through WorkspaceStore is found by both paths at once after the next call.
  await w.addNote(20, { path: "shared/fresh.md", body: "# Fresh\nneedle freshword\n" });
  const oldWordAfter = await objectSearchAnswer(oldStore, "team", rules.rules, rules.overrides, "freshword", "", { set() {} });
  const newWordAfter = (await w.ss("ss.word", { query: "freshword", reader: GUEST })).body;
  const newGrepAfter = (await w.ss("ss.grep", { pattern: "freshword", reader: GUEST })).body;
  assert.deepEqual(oldWordAfter.hits.map((hit) => hit.key), ["shared/fresh.md"]);
  assert.deepEqual(newWordAfter.hits.map((hit) => hit.key), ["shared/fresh.md"]);
  assert.deepEqual(newGrepAfter.notes.map((note) => note.path), ["shared/fresh.md"]);
});

test("rollback catch-up answers busy for old word, meaning and grep paths instead of the note-by-note/scan fallbacks", async (t) => {
  // Word: the object index cannot answer (behind) while rollback is on -> busy error, no scan.
  const rules = parsedRules(GUEST_RULES);
  let reads = 0;
  const store = {
    ...withPrivacyAuthority(withServedTree({ async list() { return { objects: [], truncated: false }; }, async get() { return ((reads += 1), null); } }), { rules: GUEST_RULES }),
    objectSearch: { search: async () => ({ served: false, waiting: 5 }), searchBuild: async () => ({ served: true, waiting: 0 }) },
    searchRollback: true,
    meaningOn: true,
    ai: AI,
  };
  const busy = await toolSearchNotes(store, "team", rules.rules, rules.overrides, "needle");
  assert.equal(busy.isError, true);
  assert.match(busy.content[0].text, /Search is catching up, so nothing was searched\. Try again in a few seconds\./);
  assert.doesNotMatch(busy.content[0].text, /no matches/i);
  assert.equal(reads, 0, "no scan fallback");

  // Meaning: the object's meaning index is behind while rollback is on -> meaningBusy, never Vectorize.
  let vectorizeCalls = 0;
  const meaningStore = {
    actor: { workspaceId: "ws-1" },
    meaningOn: true,
    ai: AI,
    searchRollback: true,
    objectMeaning: { meaningQuery: async () => ({ served: false, waiting: 2 }) },
    meaningIndex: { state: "ready", accountId: "acct", apiToken: "token" },
  };
  const fetchImpl = async () => {
    vectorizeCalls += 1;
    return new Response("{}", { status: 500 });
  };
  const matches = await meaningMatches(meaningStore, { query: "lantern", scope: "team", isVisible: () => true, fetchImpl });
  assert.equal(matches, null);
  assert.equal(meaningStore.meaningBusy, true);
  assert.equal(vectorizeCalls, 0, "no Vectorize fallback during rollback catch-up");
  const merged = await withMeaning(meaningStore, { hits: [], matchCount: 0, matchCountIsFloor: false }, matches, { query: "lantern" });
  assert.equal(merged.meaningBusy, true);

  // Grep: WorkspaceStore answers busy with indexOnly when its grep index cannot serve (unready/behind), and
  // the gateway turns that into the exact busy error with no note reads.
  const w = world(t, { grepIndex: "on" });
  await w.addNote(1, { path: "shared/a.md", body: "needle" });
  const wsAnswer = await w.wsCall("ws.grep", { pattern: "needle", scope: "private", groups: [], audience: "member", indexOnly: true });
  assert.equal(wsAnswer.body.served, true);
  assert.equal(wsAnswer.body.error, SEARCH_BUSY_MESSAGE);
  const client = { grep: async (request) => (await w.wsCall("ws.grep", request)).body };
  const objectGrep = objectFirstGrep({ client, home: HOMES.OBJECT, scope: "private", names: [], workspaceId: "ws-1", rollback: true });
  const result = await toolGrepNotes({ objectGrep }, "private", parsedRules(MEMBER_RULES).rules, parsedRules(MEMBER_RULES).overrides, { grep: "needle" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Search is catching up, so nothing was searched\. Try again in a few seconds\./);
  assert.doesNotMatch(result.content[0].text, /no lines match/i);
});

test("routed word applies the gateway canSee/apart filter and does not route when behind or off the object home", async () => {
  const rules = parsedRules(GUEST_RULES);
  let calls = 0;
  const fakeWord = async () => {
    calls += 1;
    return {
      served: true,
      hits: [
        { key: "shared/a.md", title: "A", snippets: ["ok"] },
        { key: "shared/seed.md", title: "Seed", snippets: ["apart"] },
        { key: "private/p.md", title: "P", snippets: ["hidden"] },
      ],
      matchCount: 3,
      matchCountIsFloor: false,
    };
  };
  const store = { searchSplit: { word: fakeWord } };
  const out = await objectSearchAnswer(store, "team", rules.rules, rules.overrides, "needle", "", { set() {} }, { apart: "shared/seed.md" });
  assert.deepEqual(out.hits.map((hit) => hit.key), ["shared/a.md"]);
  assert.equal(out.matchCount, 1, "hidden and apart hits are removed from the count");
  assert.equal(out.matchCountIsFloor, true);
  assert.equal(calls, 1);

  // Behind: the object path would refuse, so word search does not route (old path is answered instead).
  calls = 0;
  const behind = { searchSplit: { word: fakeWord }, objectReading: { home: HOMES.OBJECT, behind: true } };
  assert.equal(await objectSearchAnswer(behind, "team", rules.rules, rules.overrides, "needle", "", { set() {} }), null);
  assert.equal(calls, 0);

  // Non-object home: the split ops cannot serve, so routing stays off and the old path is used.
  const bucket = { searchSplit: { word: fakeWord }, objectReading: { home: HOMES.BUCKET, behind: false } };
  assert.equal(await objectSearchAnswer(bucket, "team", rules.rules, rules.overrides, "needle", "", { set() {} }), null);
  assert.equal(calls, 0);
});

test("copied-rules prefilter narrows a seat run like judgedReader", () => {
  const snapshot = {
    member: MEMBER_RULES,
    guest: GUEST_RULES,
    membersHome: ACCESS_HOMES.OBJECT,
    groupNames: ["@g"],
    members: [{ userId: "u1", role: "owner", groups: ["g"] }],
  };
  const seat = prefilterForReader(snapshot, { scope: "private", audience: "member", groups: ["@g"], userId: "u1", seatRun: true });
  assert.equal(seat.ok, true);
  assert.equal(seat.sees("projects/note.md"), true, "team readable");
  assert.equal(seat.sees("private/note.md"), false, "seat run never reads as owner");
  const ordinary = prefilterForReader(snapshot, { scope: "private", audience: "member", groups: [], userId: "u1" });
  assert.equal(ordinary.sees("private/note.md"), true, "owner's private scope still reads private notes");
});

test("routed word wordStats count authorized-visible chunks and hits carry per-hit words for shared ranking", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "# A\nneedle visible a\n" });
  await w.addNote(2, { path: "shared/b.md", body: "# B\nneedle visible b\n" });
  await w.addNote(3, { path: "private/p.md", body: "# P\nneedle private\n" });
  const answer = (await w.ss("ss.word", { query: "needle", reader: GUEST, stats: ["needle"] })).body;
  assert.equal(answer.served, true);
  assert.equal(answer.wordStats.n, 2);
  assert.equal(answer.wordStats.df.needle, 2, "chunk frequency, not distinct path count");
  for (const hit of answer.hits) {
    assert.ok(hit.words && typeof hit.words.len === "number", JSON.stringify(hit));
    assert.ok(hit.words.tf.needle >= 1);
  }
  // A setup read has no copied-rule prefilter (sees: null): counts are omitted rather than counting hidden notes.
  const real = w.search.workspace.bind(w.search);
  w.search.workspace = async (workspaceId, op, fields = {}) => {
    if (op === "ws.search.authorize") return { served: true, authorized: (fields.candidates ?? []).map((candidate, index) => ({ ...candidate, index })), encrypted: [] };
    return real(workspaceId, op, fields);
  };
  const setup = (await w.ss("ss.word", { query: "needle", reader: { scope: "team", audience: "member", groups: [], setupRead: true }, stats: ["needle"] })).body;
  assert.equal(setup.served, true, JSON.stringify(setup));
  assert.equal(setup.wordStats, undefined);
});

test("routed grep paging from a truncated no-match scan returns a cursor and finishes without permanent busy", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/zzzz-boundary.md", body: "plain note no match here" });
  assert.equal((await w.ss("ss.grep", { pattern: "plain", reader: GUEST })).body.served, true);
  // Fill the copy past GREP_SCAN_LIMIT (10,000) with metadata rows around the real authorized boundary row.
  const noteSql = (rowId, path, etag, encrypted, text) => `INSERT INTO ss_notes (row_id, path, etag, encrypted, chunked, text) VALUES ('${rowId}', '${path}', '${etag}', ${encrypted}, 0, ${text === null ? "NULL" : `'${text}'`})`;
  w.search.sql.exec("BEGIN");
  for (let n = 0; n < 9999; n += 1) {
    const id = String(n).padStart(5, "0");
    w.search.sql.exec(noteSql(`fake-a-${id}`, `shared/a-${id}.md`, "e", 0, "plain note no match here"));
  }
  w.search.sql.exec(noteSql("fake-extra", "shared/zzzz-extra.md", "e", 0, "plain note no match here"));
  w.search.sql.exec("COMMIT");
  const first = (await w.ss("ss.grep", { pattern: "needle-absent", reader: GUEST })).body;
  assert.equal(first.served, true, JSON.stringify(first));
  assert.equal(first.busy, false);
  assert.deepEqual(first.notes, []);
  assert.equal(first.cursor, "shared/zzzz-boundary.md", "the cursor is the last scanned authorized path, not the last match");
  const second = (await w.ss("ss.grep", { pattern: "needle-absent", cursor: first.cursor, reader: GUEST })).body;
  assert.equal(second.served, true);
  assert.deepEqual(second.notes, []);
  assert.equal(second.cursor, null);
});

test("routed grep fails closed busy when visible encrypted notes exceed the authorize budget", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/base.md", body: "plain" });
  assert.equal((await w.ss("ss.grep", { pattern: "plain", reader: GUEST })).body.served, true);
  w.search.sql.exec("BEGIN");
  for (let n = 0; n < 405; n += 1) {
    w.search.sql.exec(`INSERT INTO ss_notes (row_id, path, etag, encrypted, chunked, text) VALUES ('enc-${n}', 'shared/enc-${String(n).padStart(3, "0")}.md', 'e', 1, 0, NULL)`);
  }
  w.search.sql.exec("COMMIT");
  const real = w.search.workspace.bind(w.search);
  w.search.workspace = async (workspaceId, op, fields = {}) => {
    if (op === "ws.search.authorize") {
      return { served: true, authorized: fields.candidates.filter((c) => c.path === "shared/base.md").map((c) => ({ ...c, index: fields.candidates.indexOf(c) })), encrypted: fields.candidates.filter((c) => c.path !== "shared/base.md").map((c) => c.path) };
    }
    return real(workspaceId, op, fields);
  };
  const answer = (await w.ss("ss.grep", { pattern: "plain", reader: GUEST })).body;
  assert.equal(answer.busy, true);
  assert.equal(answer.error, SEARCH_BUSY_MESSAGE);
});

test("rollback or routing fails closed busy for grep when the object refuses the reader (behind/home)", async () => {
  const client = { grep: async () => ({ served: true, notes: [], indexed: true }) };
  const rules = parsedRules(GUEST_RULES);
  const store = withPrivacyAuthority(withServedTree({ async list() { return { objects: [], truncated: false }; }, async get() { return null; } }), { rules: GUEST_RULES });
  const cases = [
    objectFirstGrep({ client, home: HOMES.OBJECT, behind: true, scope: "team", names: [], workspaceId: "ws-1", routing: true }),
    objectFirstGrep({ client, home: HOMES.OBJECT, behind: true, scope: "team", names: [], workspaceId: "ws-1", rollback: true }),
    objectFirstGrep({ client, home: HOMES.BUCKET, scope: "team", names: [], workspaceId: "ws-1", routing: true }),
    objectFirstGrep({ client, home: HOMES.OBJECT, behind: true, scope: "team", names: [], workspaceId: "ws-1", split: { grep: async () => ({ served: true, notes: [], indexed: true }) } }),
  ];
  for (const objectGrep of cases) {
    assert.equal(typeof objectGrep, "function");
    const result = await toolGrepNotes({ ...store, objectGrep }, "team", rules.rules, rules.overrides, { grep: "needle" });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Search is catching up/);
  }
});

test("a busy non-here workspace is named unreached, not silently treated as an empty result", async () => {
  const rules = parsedRules(GUEST_RULES);
  const opened = new Map([
    ["home", { store: {}, scope: "team", rules: rules.rules, overrides: rules.overrides }],
    ["other", { store: {}, scope: "team", rules: rules.rules, overrides: rules.overrides }],
  ]);
  const input = {
    query: "needle",
    prefix: "",
    several: true,
    workspaces: [{ name: "home", here: true }, { name: "other", here: false }],
    unreached: [],
    byWords: {
      home: { hits: [], matchCount: 0, matchCountIsFloor: false },
      other: { hits: [], matchCount: 0, matchCountIsFloor: false, busy: true, error: SEARCH_BUSY_MESSAGE },
    },
    byMeaning: { home: null, other: null },
    meaningBusy: {},
  };
  const out = await SEARCH_NODES.visible(input, { ctx: { opened } });
  assert.deepEqual(out.unreached, ["other"]);
  assert.deepEqual(out.workspaces.map((ws) => ws.name), ["home"]);
});

test("routing alone serves when CONTEXT_SEARCH_OUTBOX is left off (serve turns the outbox on)", async (t) => {
  const w = world(t, { serve: "on", outboxMode: "off" });
  await w.addNote(1, { path: "shared/a.md", body: "needle served alone" });
  const answer = (await w.ss("ss.grep", { pattern: "needle", reader: GUEST })).body;
  assert.equal(answer.served, true, JSON.stringify(answer));
  assert.deepEqual(answer.notes.map((note) => note.path), ["shared/a.md"]);
});

test("email fallback reports a busy synced-notes search instead of nothing matched", async () => {
  const rules = parsedRules(GUEST_RULES);
  const store = {
    searchSplit: {
      word: async () => ({ served: false, busy: true, reason: "behind" }),
      meaning: async () => ({ served: false, busy: true, reason: "behind" }),
    },
    email: {
      search: async () => ({
        ok: false,
        refused: "unavailable",
        mailboxes: [{ address: "me@example.com", folder: "0-inbox/email/me-at-example-com" }],
      }),
    },
  };
  const out = await toolSearchEmail(store, "team", rules.rules, rules.overrides, { query: "lease" });
  const text = out.content.map((part) => part.text).join("\n");
  assert.match(text, /could not be searched/);
  assert.match(text, /Search is catching up/);
  assert.doesNotMatch(text, /Nothing matched in their synced mail notes/);
});

test("grep authorizes encrypted skips and hits together, including case-sensitive indexed scans", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/a.md", body: "needle" });
  await w.addNote(2, { path: "shared/b.md", body: ENCRYPTED_BODY });
  const real = w.search.workspace.bind(w.search);
  const batches = [];
  w.search.workspace = async (workspaceId, op, fields) => {
    if (op === "ws.search.authorize") batches.push(fields.candidates.map(({ path }) => path).sort());
    return await real(workspaceId, op, fields);
  };
  for (const caseSensitive of [false, true]) {
    batches.length = 0;
    const answer = (await w.ss("ss.grep", { pattern: "needle", caseSensitive, reader: GUEST })).body;
    assert.equal(answer.encrypted, 1);
    assert.deepEqual(batches, [["shared/a.md", "shared/b.md"]]);
  }
});

test("the new store ranks word hits as the old one does: by folder names, and logs after the notes", async (t) => {
  const w = world(t);
  await w.addNote(1, { path: "shared/reading-group/luke/untitled.md", body: "# Untitled\nA shepherd.\n" });
  await w.addNote(2, { path: "shared/rota.md", body: "# Rota\nLuke missed the reading for his group.\n" });
  for (let n = 10; n < 16; n += 1) await w.addNote(n, { path: `shared/retired/run-${n}.md`, body: "# Harbour plan\nharbour plan harbour plan\n" });
  await w.addNote(3, { path: "shared/quay.md", body: "# Quay\nWe agreed the plan for the harbour after a long talk about boats and money.\n" });
  const rules = parsedRules(GUEST_RULES);
  for (const query of ["reading group luke", "harbour plan", "shepherd"]) {
    const old = await objectSearchAnswer({ objectSearch: workspaceClient(w.gatewayEnv, "ws-1") }, "team", rules.rules, rules.overrides, query, "", { set() {} });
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
  await w.addNote(1, { path: "shared/reading-group/luke/untitled.md", body: "# Untitled\nA shepherd.\n" });
  const keys = async (query) => (await w.ss("ss.word", { query, reader: GUEST })).body.hits.map((hit) => hit.key);
  assert.deepEqual(await keys("reading luke"), ["shared/reading-group/luke/untitled.md"]);
  w.search.sql.exec("UPDATE ss_word_team SET headings = 'untitled'");
  w.search.sql.exec("DELETE FROM ss_meta WHERE name = 'word_names'");
  assert.deepEqual(await keys("reading luke"), []);
  assert.deepEqual(await keys("shepherd"), ["shared/reading-group/luke/untitled.md"], "served meanwhile, never busy");
  await w.search.alarm();
  assert.deepEqual(await keys("reading luke"), ["shared/reading-group/luke/untitled.md"]);
});
