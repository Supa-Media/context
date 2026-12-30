import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { texObjects } from "../src/texStore/objects.js";
import { runNoteQuery } from "../src/live/queryNotes.js";
import { createDataClient, queryNotes } from "../../../packages/sdk/index.js";

const folder = "products";
const id = n => "0199a000-0000-7000-8000-" + String(n).padStart(12, "0");
const key = n => "notes/" + id(n) + ".md";
const candidate = n => ({ path: folder + "/" + n + ".md", noteId: id(n) });
const yes = () => true;

async function setup(texts) {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const objects = texObjects(sql);
  const facts = workspaceFacts(sql, objects);
  const candidates = texts.map((_, i) => candidate(i));
  rows.put(candidates.map((row, i) => ({ ...row, id: String(i), kind: "file", at: 1 })));
  for (const [i, text] of texts.entries()) await objects.put(key(i), text);
  const ask = (query, sees = yes, selected = candidates) => facts.queryNotes({ folder, candidates: selected, query }, sees, yes);
  const ids = async query => (await ask(query)).page.rows.map(r => r.noteId);
  return { sql, objects, candidates, ask, ids, facts, rows };
}
const doc = lines => "---\n" + lines + "\n---\nBody";

test("numbers, dates, exact text, lists and missing fields have deterministic comparisons", async () => {
  const { ids } = await setup([
    doc("price: -1.20\ndate: 2026-02-04\ntags: [tea, milk]\nstock: true"),
    doc("price: 0\ndate: 2026-02-03\ntags: [tea]\nstock: false"),
    doc("price: 1.5e1\ndate: 2026-01-01\ntags: [herbal]"),
    doc("price: 5kg\nconstructor: book"), doc("other: 0"),
    doc("context_encryption: v1\nprice: 1"),
  ]);
  assert.deepEqual(await ids({ where: { price: { gte: -1.2, lte: 0 }, tags: { contains: "tea" } } }), [id(0), id(1)]);
  assert.deepEqual(await ids({ where: { price: { gt: 0 } } }), [id(2)]);
  assert.deepEqual(await ids({ where: { price: 0, stock: false } }), [id(1)]);
  assert.deepEqual(await ids({ where: { price: "1.5e1" } }), [id(2)]);
  assert.deepEqual(await ids({ where: { stock: { ne: false } } }), [id(0)]);
  assert.deepEqual(await ids({ where: { price: { exists: false } } }), [id(4)]);
  assert.deepEqual(await ids({ where: { constructor: "book" } }), [id(3)]);
  assert.deepEqual(await ids({ where: { date: { lt: "2026-02-04" } }, sort: { date: "asc" } }), [id(2), id(1)]);
  assert.deepEqual(await ids({ sort: { price: "asc" } }), [0, 1, 2, 3, 4].map(id));
});

test("the object rejects a removed grant, a replaced identity and an incomplete cache", async () => {
  const { ask, objects } = await setup([doc("price: 4"), doc("price: 2")]);
  assert.equal((await ask({}, path => path !== candidate(0).path)).served, false);
  assert.equal((await ask({}, yes, [{ ...candidate(0), noteId: id(1) }])).served, false);
  const { page: { nextCursor } } = await ask({ limit: 1 });
  assert.equal((await ask({ sort: { price: "desc" }, cursor: nextCursor })).error, "stale_cursor");
  await objects.put(key(0), doc("a: " + "a".repeat(33000)));
  assert.equal((await ask({})).error, "incomplete_properties");
});

test("pages honor the byte budget and continue at the last row actually sent", async () => {
  const { ask } = await setup([doc("a: " + "a".repeat(25000)), doc("a: " + "b".repeat(25000))]);
  const first = await ask({});
  assert.equal(first.page.rows.length, 1);
  const next = await ask({ cursor: first.page.nextCursor });
  assert.equal(next.page.rows[0].noteId, id(1));
  assert.equal(next.page.nextCursor, null);
  assert.deepEqual((await ask({ select: [] })).page.rows.map(r => r.properties), [{}, {}]);
});

test("warm prices use indexed key batches without opening Markdown bodies", async () => {
  const { ask, sql, objects } = await setup(Array.from({ length: 500 }, (_, i) => doc("price: " + (500 - i))));
  const query = { sort: { price: "asc" }, limit: 10 };
  // Cold repair is bounded. A retry reuses each repaired batch.
  for (let run = 0; run < 4; run++) assert.equal((await ask(query)).error, "retry_query");
  assert.equal((await ask(query)).page.rows.length, 10);
  const exec = sql.exec.bind(sql);
  const plans = [];
  sql.exec = (statement, ...args) => {
    plans.push(exec("EXPLAIN QUERY PLAN " + statement, ...args).toArray().map(row => row.detail));
    return exec(statement, ...args);
  };
  objects.get = () => assert.fail("read a body");
  const { page } = await ask(query);
  assert.deepEqual(page.rows.map(r => r.properties.price), Array.from({ length: 10 }, (_, i) => String(i + 1)));
  assert.equal(plans.length, 9);
  for (const plan of plans.slice(0, -1)) {
    assert.ok(plan.some(l => l.includes("SEARCH r USING INDEX ws_rows_live_files")), JSON.stringify(plan));
    assert.ok(plan.some(l => l.includes("SEARCH o USING INDEX")));
    assert.ok(plan.some(l => l.includes("SEARCH f USING INDEX")));
  }
});

test("a bad filter never turns into an unrestricted folder read", async () => {
  const client = createDataClient(() => assert.fail("sent invalid request"));
  for (const option of [{ limit: 101 }, { limit: 1.5 }, { cursor: "0" }, { select: "price" },
    { sort: { price: "down" } }, { where: { price: { less: 3 } } }, { where: { price: Infinity } },
    { where: { stock: { exists: "yes" } } }, { where: { a: null } }, { userId: "other" }]) {
    await assert.rejects(client.table(folder).query(option), TypeError);
    assert.throws(() => queryNotes.mcp({ folder, ...option }), TypeError);
  }
  await assert.rejects(client.table("../bad").query(), TypeError);
  await assert.rejects(client.table(folder).query(null), TypeError);
  await assert.rejects(client.table(folder).query({ folder: "different" }), TypeError);
  await assert.rejects(createDataClient(async () => ({ kind: "folderNotes" })).table(folder).query(), /unavailable/);
});

test("fail closed on a partial manifest or changed authority and check both layers before paging", async () => {
  const privacy = { rules: [], overrides: new Map() };
  const entries = [candidate(1), { ...candidate(2), path: "elsewhere/b.md" }];
  const client = { rows: { manifest: async () => ({ served: true, entries, cursor: null }) },
    facts: async () => assert.fail("unexpected facts") };
  const store = { objectReading: { scope: "team", names: [], home: "object", client } };
  const ask = () => runNoteQuery(store, "team", folder, {}, privacy);
  assert.deepEqual((await ask()).rows, []);
  client.rows.manifest = async () => ({ served: true, entries, cursor: "more" });
  assert.equal((await ask()).error, "folder_too_large");
  client.rows.manifest = async () => ({ served: true, entries, behind: true });
  assert.equal((await ask()).error, "note_query_unavailable");
  store.objectReading.behind = true;
  assert.equal((await ask()).error, "note_query_unavailable");
  assert.equal((await runNoteQuery({}, "team", folder, {}, privacy)).error, "note_query_unavailable");
});

test("the first request reserves enough bytes for every continuation", async () => {
  const wide = { folder, limit: 1, select: Array.from({ length: 31 }, (_, i) => "x".repeat(123) + i) };
  assert.throws(() => queryNotes.request(wide), /4 KiB/);
  const ok = { ...wide, select: wide.select.slice(1) };
  assert.ok(queryNotes.request(ok));
  assert.ok(queryNotes.request({ ...ok, cursor: "1999." + "a".repeat(64) }));
});

test("aggregate text sort keys are bounded even when the projection is empty", async () => {
  const { ask } = await setup(Array.from({ length: 40 }, (_, i) => doc("title: " + "一".repeat(31000) + i)));
  assert.equal((await ask({ select: [], sort: { title: "asc" } })).error, "sort_too_large");
  assert.equal((await ask({ select: [], limit: 1 })).page.rows.length, 1);
});

test("a property projection still marks the turn even without the trust column", async () => {
  const { newLedger, recordRead } = await import("../src/privacy/egress.js");
  const { ask } = await setup([doc("type: meeting\ntrust: untrusted\nattendees: [Pat, Taylor]")]);
  const query = { select: ["attendees"] };
  const { page } = await ask(query);
  assert.deepEqual(page.rows[0].properties, { attendees: ["Pat", "Taylor"] });
  const ledger = newLedger();
  const seen = (args, result) => recordRead(ledger, { name: "list_notes", args, result });
  seen({}, { content: [] });
  seen({ query }, { isError: true });
  assert.equal(ledger.untrusted, false);
  seen({ query }, { content: [{ type: "text", text: JSON.stringify(page) }] });
  assert.ok(ledger.untrusted && ledger.outside);
});

test("the ChatGPT list_notes contract accepts property names chosen by the caller", async () => {
  const { operationSchema } = await import("../src/mcp/chatgpt/tools.js");
  const schema = operationSchema({ target: "list_notes" }).properties.query;
  assert.equal(schema.additionalProperties, false);
  for (const key of ["where", "sort"]) assert.notEqual(schema.properties[key].additionalProperties, false);
});

test("project diagnosis reads only current visible sheets and rejects a stale cursor", async () => {
  const {ask: read, facts, rows, candidates} = await setup([doc("status: active"), doc("status: active")]);
  const path = "products/0.lifecycle.csv";
  const save = etag => rows.put([{id:"sheet",noteId:id(3),kind:"file",path,at:10,etag}]);
  save("s1");
  const options = {diagnose:true,limit:1,select:["status"]};
  const text = "id,step,type,state,estimate_min,seat,check_run\nqa,Test,subagent approval,waiting,15,cto,private-marker";
  facts.projectSheetSaved({path,etag:"s1",text});
  assert.equal((await read(options)).page.rows[0].diagnosis.state,"unavailable");
  const ask = (input, sees) => read(input, sees, candidates.map(row => ({...row, sheetVisible:true})));
  const first = (await ask(options)).page;
  assert.equal(first.rows[0].diagnosis.state,"review");
  assert.equal(first.rows[0].diagnosis.total,15);
  assert.ok(!JSON.stringify(first).includes("private-marker"));
  const hidden = (await ask(options, p => p !== path)).page;
  assert.equal(hidden.rows[0].diagnosis.state,"unavailable");
  save("s2");
  assert.equal((await ask({...options,cursor:first.nextCursor})).error,"stale_cursor");
  assert.equal((await ask(options)).page.rows[0].diagnosis.state,"unavailable");
  assert.equal((await ask(options,p=>p!==path)).page.nextCursor,hidden.nextCursor);
});
test("diagnosis handles a large authorized project without returning unselected fields", async () => {
  const {ask} = await setup([doc("title: Hello\nother: " + "a".repeat(33000))]);
  const {page} = await ask({diagnose:true,select:["title"]});
  assert.deepEqual(page.rows[0].properties,{title:"Hello"});
  assert.deepEqual((await ask({select:["title"]})).page.rows[0].properties,{title:"Hello"});
  assert.equal((await ask({})).error,"incomplete_properties");
});

test("session clearance separately authorizes each project lifecycle", async () => {
  const note = candidate(0);
  const privacy = {rules: [], overrides: new Map([[note.path,"team"]])};
  let seen;
  const client = { rows: { manifest: async () => ({served:true, entries:[note], stamp:"ok"}) },
    facts: async input => {
      seen = input.candidates[0];
      return {served:true,page:{kind:"noteQuery", rows:[], nextCursor:null}};
    }};
  const store = { objectReading: {scope:"team", names:[], home:"object", client} };
  const check = () => runNoteQuery(store,"team",folder,{diagnose:true},privacy);
  await check();
  assert.deepEqual(seen,note);
  privacy.overrides.set(folder+"/0.lifecycle.csv","team");
  await check();
  assert.deepEqual(seen,{...note,sheetVisible:true});
});

test("cold diagnoses read only authorized page sheets at the snapshot version without waiting for a bot", async () => {
  const { facts, rows, candidates } = await setup(Array(10).fill(doc("status: active")));
  const privacy = { rules: [], overrides: new Map() };
  const paths = candidates.map(({path}, i) => {
    const sheet = path.replace(/\.md$/, ".lifecycle.csv");
    privacy.overrides.set(path, "team");
    if (i !== 9) privacy.overrides.set(sheet, "team");
    rows.put([{id:"sheet"+i, noteId:id(100+i),kind:"file",path:sheet,at:10,etag:"s1"}]);
    return sheet;
  });
  const reads = [];
  const text = "id,step,type,state,estimate_min,seat,check_run\nqa,Test,subagent approval,waiting,15,cto,private-marker";
  let calls = 0;
  const client = { rows: { manifest: async () => ({served:true, entries:candidates, stamp:"ok"}) },
    facts: async input => {
      calls++;
      assert.equal(input.stamp,"ok");
      assert.ok(!JSON.stringify(input).includes("private-marker"));
      return facts.queryNotes(input, p => p !== paths[8], yes);
    }};
  const store = {objectReading:{scope:"team",names:[],home:"object",client}, get:async path => {
    reads.push(path);
    return {etag:path===paths[2]?"changed":"s1",text:async()=>text};
  }};
  const read = input => runNoteQuery(store,"team",folder,{diagnose:true,...input},privacy);
  const page = await read({});
  assert.equal(page.rows.length,10);
  assert.deepEqual(reads.sort(), paths.slice(0,8));
  assert.equal(calls,2);
  assert.deepEqual(page.rows.map(r=>r.diagnosis.state),["review","review","unavailable","review","review","review","review","review","unavailable","unavailable"]);
  assert.ok(!/private-marker|missing|s1/.test(JSON.stringify(page)));
  reads.length=0;
  const first = await read({limit:1});
  assert.deepEqual(reads,[paths[0]]);
  facts.projectSheetSaved({path:paths[0],etag:"s1",text});
  assert.deepEqual(await read({limit:1}),first);
  assert.deepEqual(reads,[paths[0]]);
  assert.equal((await read({limit:1,cursor:first.nextCursor})).rows[0].path,candidates[1].path);
});

test("a sheet warming during a query cannot advance the cursor past an unread project", async () => {
  const {facts, rows, candidates} = await setup(Array(10).fill(doc("status: active")));
  const privacy = {rules: [], overrides: new Map()};
  const text = "id,step,state,estimate_min\nt,Build,active,30";
  const seen = [];
  for (const [i, {path}] of candidates.entries()) {
    const sheet = path.replace(/\.md$/, ".lifecycle.csv");
    privacy.overrides.set(path, "team");
    privacy.overrides.set(sheet, "team");
    rows.put([{id:"s"+i,noteId:id(150+i),path:sheet,kind:"file",etag:"v",size:i===9?999999:40,at:10}]);
  }
  const client = {rows:{manifest:async()=>({served:true,entries:candidates,stamp:"ok"})},
    facts: input => facts.queryNotes(input, yes, yes)};
  const store = {objectReading:{scope:"team",names:[],home:"object",client}, get: async path => {
    seen.push(path);
    if (seen.length===1) facts.projectSheetSaved({path,etag:"v",text});
    return {etag:"v",text:async()=>text};
  }};
  const read = input => runNoteQuery(store,"team",folder,{diagnose:true,...input},privacy);
  const first = await read({});
  assert.equal(first.rows.length,8);
  const next = await read({cursor:first.nextCursor});
  assert.equal(next.rows[0].diagnosis.total,30);
  assert.equal(next.rows[1].diagnosis.state,"unavailable");
  assert.equal(seen.length,9);
});

test("folder overflow recovery respects visibility and never treats partial link facts as complete", async () => {
  const {facts, objects} = await setup([doc("title: Large\nextra: " + "x".repeat(33000))]);
  const path = candidate(0).path;
  const listing = {paths:[path], folderListing:true};
  assert.deepEqual(facts.props(listing, () => false).props, []);
  assert.equal(JSON.parse(facts.props(listing, yes).props[0].props).properties.title, "Large");
  assert.deepEqual(facts.props({paths:[path]}, yes).props, []);
  const get = objects.get;
  objects.get = (...args) => ({...get.apply(objects, args), etag:"different"});
  assert.deepEqual(facts.props(listing, yes).props, []);
});

test("a legacy meeting extension is reflected in numeric filters and projections", async () => {
  const { ask } = await setup([
    doc('type: meeting\nduration: 34m\nduration-ms: "1893000"'),
    doc('type: task\nduration: 34m\nduration-ms: "1893000"'),
  ]);
  const result = await ask({ where: { "duration-ms": { gte: 2000000 } }, select: ["duration-ms"] });
  assert.deepEqual(result.page.rows.map(row => row.properties), [{ "duration-ms": "2040000" }]);
});
