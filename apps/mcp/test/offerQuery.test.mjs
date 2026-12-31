// The notes an app's offered index holds, asked for by another app's page: found wherever they are by one value, and only
// what the reader may see (`workspaceStore/offerQuery.js`, `live/offerQuery.js`). The app here is made up.
//
// Sabotage, confirmed: each guard in those two files, `apps/offerQuestion.js` and the two lines in serve.js taken out in
// turn fails a test here, but those that check again what another layer already refuses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { compileIndexes } from "../src/apps/indexCatalog.js";
import { offerQuestion } from "../src/apps/offerQuestion.js";
import { handleFolderNotes } from "../src/live/folderNotesRoute.js";
import { runOfferQuery } from "../src/live/offerQuery.js";
import { ENABLEMENT_KEY, noDecisions, renderEnablement, withDecision } from "../src/plugins/enablement.js";
import { PRE_PARSED_RULES, PrivacyOverrides } from "../src/privacy/engine.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { texObjects } from "../src/texStore/objects.js";
import { defineApp } from "../../../packages/sdk/app.js";

const id = (n) => "0199b000-0000-7000-8000-" + String(n).padStart(12, "0");
const key = (n) => "notes/" + id(n) + ".md";
const note = (lines, heading) => `---\n${lines}\n---\n${heading ? "# " + heading + "\n" : ""}Body`;
const yes = () => true;

const garden = (over = {}) => defineApp({
  id: "garden", name: "Garden", version: "1.0.0", schemaVersion: 1, permissions: ["notes.read"], actions: [], views: [],
  indexes: [{ id: "pickings", version: 1, scope: "workspace", where: { field: "type", op: "equals", value: "picking" },
    fields: ["type", "weight", "recipe", "soil"], orderBy: { field: "path", direction: "asc" }, include: [] }],
  offers: [{ index: "pickings", columns: { title: "text", weight: "text", recipe: "text" }, filter: ["recipe"] }], ...over,
});
const catalog = compileIndexes([garden()]);
const OFFER = "garden.pickings";

const NOTES = [
  ["2026/05/leeks.md", note("type: picking\nrecipe: KIT-1\nweight: 12\nsoil: secret", "Leeks for soup")],
  ["2026/06/kale.md", note("type: picking\nrecipe: KIT-1\nweight: 3\ntitle: Kale", "Another heading")],
  ["kitchen/diary/peas.md", note("type: picking\nrecipe: KIT-1\nweight: 7")],
  ["2026/06/other.md", note("type: picking\nrecipe: KIT-2", "Other")],
  ["2026/06/plan.md", note("type: plan\nrecipe: KIT-1", "Not a picking")],
  ["2026/06/private.md", note("type: picking\nrecipe: KIT-1", "Private")],
  ["2026/06/sealed.md", note("context_encryption: v1\ntype: picking\nrecipe: KIT-1", "Sealed")],
  ["top.md", note("type: picking\nrecipe: KIT-3", "At the top")],
  [".context/trash/old.md", note("type: picking\nrecipe: KIT-1", "Not anybody's to read")],
];
const team = (path) => path !== "2026/06/private.md";
const QUERY = { where: { recipe: "KIT-1" }, select: ["title", "weight"], sort: { weight: "desc" }, limit: 10 };

async function world(notes = NOTES) {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const objects = texObjects(sql);
  const w = { sql, rows, objects, facts: workspaceFacts(sql, objects, { catalog }) };
  let at = 0;
  w.put = async (n, path, text) => {
    if (text !== undefined) await objects.put(key(n), text);
    rows.put([{ id: String(n), noteId: id(n), path, kind: "file", at: ++at, ...(n % 2 ? { storageKey: key(n) } : {}) }]);
    w.facts.noteIndexNoted(key(n));
  };
  w.once = (query = QUERY, sees = yes) => w.facts.queryOffer({ offer: OFFER, query, stamp: "s" }, sees);
  w.ask = async (query, sees) => {
    for (let ask = 0; ask < 30; ask++) {
      const answer = await w.once(query, sees);
      if (answer.error !== "retry_query") return answer;
    }
    return assert.fail("never settled");
  };
  for (const [n, [path, text]] of notes.entries()) await w.put(n, path, text);
  return w;
}
const paths = ({ page }) => page.rows.map((row) => row.path);

test("the app's own notes holding the value, from every folder, sorted, with a heading for a missing title", async () => {
  const w = await world();
  const { page } = await w.ask(QUERY, team);
  assert.deepEqual(page.rows.map(({ path, properties }) => [path, properties]), [
    ["2026/05/leeks.md", { title: "Leeks for soup", weight: "12" }],
    ["kitchen/diary/peas.md", { weight: "7" }],
    ["2026/06/kale.md", { title: "Kale", weight: "3" }],
  ]);
  assert.equal(page.nextCursor, null);
  assert.deepEqual(paths(await w.ask({ ...QUERY, where: { recipe: "KIT-3" } })), ["top.md"]);
  // A folder's question still answers with the properties a note has.
  const folder = await w.facts.queryNotes({ folder: "2026/05", candidates: [{ path: "2026/05/leeks.md", noteId: id(0) }], query: { select: ["title", "weight"] } }, yes, yes);
  assert.deepEqual(folder.page.rows[0].properties, { weight: "12" });
  assert.deepEqual(paths(await w.ask({ ...QUERY, where: { recipe: "KIT-9" } })), []);
  assert.deepEqual(paths(await w.ask({ ...QUERY, where: { recipe: "KIT-1", weight: { gt: 5 } } })), ["2026/05/leeks.md", "kitchen/diary/peas.md"]);
});

test("a save, a move, a deletion and a new kind are seen by the next question", async () => {
  const w = await world();
  await w.ask();
  await w.put(3, "2026/06/other.md", note("type: picking\nrecipe: KIT-1\nweight: 99", "Other"));
  await w.put(0, "archive/leeks.md");
  await w.put(1, "2026/06/kale.md", note("type: plan\nrecipe: KIT-1"));
  w.rows.remove(["2"], 900);
  assert.deepEqual(paths(await w.ask(QUERY, team)), ["2026/06/other.md", "archive/leeks.md"]);
});

test("a note the reader may not see is never counted, named or titled", async () => {
  const w = await world();
  const query = { ...QUERY, limit: 3 };
  const seen = await w.ask(query, team);
  assert.equal(seen.page.nextCursor, null);
  assert.ok(!JSON.stringify(seen).toLowerCase().includes("private"));
  assert.ok((await w.ask(query)).page.nextCursor);
  assert.deepEqual(await w.ask(query, () => false), { served: true, matched: [], page: { kind: "noteQuery", rows: [], nextCursor: null } });
});

test("other notes holding the value cost no row, up to a limit that is told", async () => {
  // Too many properties to keep: found by its value all the same.
  const wide = ["2026/07/wide.md", note("type: picking\nrecipe: KIT-1\nweight: 1\nextra: " + "e".repeat(33000), "Wide")];
  const many = (count) => Array.from({ length: count }, (_, n) => [`plans/${n}.md`, note("type: plan\nrecipe: KIT-1")]);
  const w = await world([...NOTES, wide, ...many(600)]);
  assert.deepEqual(paths(await w.ask(QUERY, team)), ["2026/05/leeks.md", "kitchen/diary/peas.md", "2026/06/kale.md", "2026/07/wide.md"]);
  assert.deepEqual(await (await world(many(2001))).ask(), { served: true, error: "folder_too_large" });
});

test("notes too large to keep whole, somewhere else, stop no question", async () => {
  const links = Array.from({ length: 2100 }, (_, n) => `[[page ${n}]] ${"w".repeat(400)}`).join("\n");
  const w = await world([...NOTES, ...Array.from({ length: 6 }, (_, n) => [`logs/${n}.md`, note("type: log") + links])]);
  assert.equal((await w.ask(QUERY, team)).page.rows.length, 3);
  assert.equal(w.sql.exec("SELECT 1 FROM ws_note_values WHERE field = ''").toArray().length, 0);
});

test("a blank title is a missing one", async () => {
  const w = await world([["a.md", note("type: picking\nrecipe: KIT-1\ntitle:", "One")], ["b.md", note('type: picking\nrecipe: KIT-1\ntitle: ""', "Two")]]);
  const { page } = await w.ask({ ...QUERY, sort: { title: "asc" } });
  assert.deepEqual(page.rows.map((row) => row.properties.title), ["One", "Two"]);
});

test("until it can say for certain it asks to be asked again, and a note kept elsewhere stands in nobody's way", async () => {
  const w = await world([...NOTES, ...Array.from({ length: 1500 }, (_, n) => [`plans/${n}.md`, note("type: plan\nrecipe: P-" + n)])]);
  w.rows.put([{ id: "t", noteId: id(9000), path: "2026/tex.md", kind: "file", at: 9000, storageKey: "tex/person:p/notes/" + id(9000) + ".md" }]);
  assert.deepEqual(await w.once(), { served: true, error: "retry_query" });
  assert.equal((await w.ask(QUERY, team)).page.rows.length, 3);
});

test("two notes at one place are no answer, as in a folder", async () => {
  const w = await world();
  await w.put(20, "2026/05/leeks.md", note("type: picking\nrecipe: KIT-1\nweight: 50", "Newer"));
  assert.deepEqual((await w.ask(QUERY, team)).served, false);
});

test("a question names offered columns only, and one exact value of a filter", async () => {
  const w = await world();
  for (const query of [
    {}, { ...QUERY, where: {} }, { ...QUERY, where: { weight: "3" } }, { ...QUERY, where: { recipe: { ne: "KIT-1" } } }, { ...QUERY, where: { recipe: 1 } },
    { ...QUERY, where: { recipe: "KIT-1", soil: "secret" } }, { ...QUERY, where: { recipe: "KIT-1", type: "plan" } }, { ...QUERY, select: ["soil"] },
    { ...QUERY, select: undefined }, { ...QUERY, select: [] }, { ...QUERY, sort: { soil: "asc" } }, { ...QUERY, linksTo: "a.md" }, { ...QUERY, diagnose: true },
    { ...QUERY, cursor: "1." + "a".repeat(64) }, { where: { recipe: "KIT-1" }, aggregate: { op: "count" } }, { ...QUERY, folder: "x" }, null,
  ]) assert.deepEqual(await w.once(query), { served: false }, JSON.stringify(query));
  // The index's own condition takes the twelfth place.
  const columns = Array.from({ length: 12 }, (_, n) => "c" + n);
  const wide = (count) => offerQuestion({ columns, filter: ["c0"], where: { field: "type", op: "present" } }, { where: Object.fromEntries(columns.slice(0, count).map((name) => [name, "1"])), select: ["c0"] });
  assert.deepEqual([Object.keys(wide(11).query.where).length, wide(11).query.where.type, wide(12)], [12, { exists: true }, null]);
  assert.deepEqual(await w.facts.queryOffer({ offer: "garden.other", query: QUERY }, yes), { served: false });
});

test("only this question goes without a folder, and never one a caller sends", async () => {
  const w = await world();
  w.rows.setHome("object");
  w.rows.putRules({ accessVersion: 1, folders: ["2026", "kitchen"].map((prefix) => ({ prefix, visibility: "team" })), notes: [{ path: "2026/06/private.md", visibility: "private" }] });
  const store = { rows: w.rows, facts: w.facts, members: null };
  const ask = (fields) => serveWorkspaceStore(store, new Request("https://ws.test/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.facts" })) }, body: JSON.stringify({ workspaceId: "w1", ask: "queryNotes", scope: "team", names: [], audience: "member", ...fields }) })).then((res) => res.json());
  await w.ask();
  assert.equal((await ask({ offer: OFFER, query: QUERY })).page.rows.length, 3);
  const judge = JSON.parse(JSON.stringify(w.rows.queryStamp({ clearance: { scope: "team", names: new Set() }, accessVersion: 1 })));
  const candidates = [{ path: "2026/05/leeks.md", noteId: id(0) }];
  for (const folder of [null, undefined, "", "2027"]) {
    for (const extra of [{}, { anywhere: true }, { matched: true }]) {
      const answer = await ask({ folder, candidates, stamp: judge, query: QUERY, ...extra });
      assert.ok(!answer.page?.rows.length, JSON.stringify([folder, extra, answer]));
    }
  }
});

test("a reader the object can't judge is told nothing", async () => {
  const w = await world();
  w.rows.setHome("object");
  const store = { rows: w.rows, facts: w.facts, members: null };
  const res = await serveWorkspaceStore(store, new Request("https://ws.test/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.facts" })) }, body: JSON.stringify({ workspaceId: "w1", ask: "queryNotes", offer: OFFER, query: QUERY, scope: "private", names: [], audience: "member" }) }));
  assert.deepEqual(await res.json(), { served: false });
});

test("the gateway asks only with the app on, and judges every note looked at again", async () => {
  const plugin = (name) => (assert.equal(name, "context-app-garden"), { id: name, context: { builtin: true, defaultEnabled: true } });
  const row = (path) => ({ noteId: id(1), path, properties: {} });
  const page = (...found) => ({ served: true, matched: found, page: { kind: "noteQuery", rows: found.map(row), nextCursor: null } });
  let answer = page("2026/05/leeks.md");
  let settings = null;
  let calls = [];
  const session = { scope: "team", scopes: ["context:read"], grantedGroups: new Set() };
  const store = {
    objectReading: { client: { facts: async (ask) => (calls.push(ask), answer) }, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1" },
    get: async (name) => name === "privacy.md" ? { [PRE_PARSED_RULES]: { rules: [{ prefix: "2026", vis: "team" }], overrides: new PrivacyOverrides([["2026/06/private.md", "private"]]) } }
      : name === ENABLEMENT_KEY && settings ? { etag: "on", text: async () => settings } : null,
  };
  const ask = (query = QUERY, offer = OFFER, who = session) => runOfferQuery(store, who, offer, query, catalog, plugin);
  assert.deepEqual(await ask(), answer.page);
  assert.equal(calls[0].offer, OFFER);
  calls = [];
  for (const [query, offer, error] of [[QUERY, "garden.other", "unknown_offer"], [QUERY, null, "unknown_offer"], [{ ...QUERY, select: ["soil"] }, OFFER, "invalid_query"]]) {
    assert.deepEqual(await ask(query, offer), { error });
  }
  settings = renderEnablement(withDecision(noDecisions(), "context-app-garden", false));
  assert.deepEqual(await ask(), { error: "app_disabled" });
  settings = "unreadable";
  assert.deepEqual(await ask(), { error: "note_query_unavailable" });
  settings = null;
  assert.deepEqual(await ask(QUERY, OFFER, { ...session, scope: "private" }), { error: "note_query_unavailable" });
  assert.deepEqual(calls, []);
  answer = { served: true, error: "retry_query" };
  assert.deepEqual(await ask(), { error: "retry_query" });
  const right = page("2026/05/leeks.md");
  for (const wrong of [
    page("2026/06/private.md"), { ...right, matched: ["2026/05/leeks.md", "2026/06/private.md"] }, { ...right, matched: [] }, { ...right, matched: undefined },
    page("2026/a.csv"), page(".context/x.md"), { ...right, page: { rows: [{ path: "2026/05/leeks.md" }] } }, { ...right, behind: true }, { served: false }, null,
  ]) {
    answer = wrong;
    assert.deepEqual(await ask(), { error: "note_query_unavailable" }, JSON.stringify(wrong));
  }
});

test("the route takes an offer or a folder, and knows no offer nobody makes", async () => {
  const store = new Proxy({}, { get: () => assert.fail("unexpected storage access") });
  const post = (body) => handleFolderNotes(new Request("https://gateway.test/files/folder-notes", { method: "POST", body: JSON.stringify(body) }), store, { scope: "team", scopes: ["context:read"] });
  assert.equal((await post({ offer: OFFER, query: QUERY })).status, 404);
  assert.equal((await post({ offer: OFFER, folder: "2026", query: QUERY })).status, 400);
});
