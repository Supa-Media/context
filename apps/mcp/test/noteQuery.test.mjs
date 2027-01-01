import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { sheetIndex } from "../src/workspaceStore/sheetIndex.js";
import { sheetCatalog } from "../src/apps/sheetCatalog.js";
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
  const sheets = sheetIndex(sql, { catalog: sheetCatalog });
  facts.projectSheetRows((noteIds, withRows) => sheets.whole("projects", "lifecycle", noteIds, withRows));
  return { sql, objects, candidates, ask, ids, facts, rows, sheets };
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
    if (!statement.includes("total_changes")) plans.push(exec("EXPLAIN QUERY PLAN " + statement, ...args).toArray().map(row => row.detail));
    return exec(statement, ...args);
  };
  objects.get = () => assert.fail("read a body");
  // A new predicate forces a fresh plan on already parsed facts.
  const { page } = await ask({ ...query, where: { price: { gt: 0 } } });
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
  const {ask: read, sheets, rows, candidates} = await setup([doc("status: active"), doc("status: active")]);
  const path = "products/0.lifecycle.csv";
  const save = etag => rows.put([{id:"sheet",noteId:id(3),kind:"file",path,at:10,etag}]);
  save("s1");
  const options = {diagnose:true,limit:1,select:["status"]};
  const text = "id,step,type,state,estimate_min,seat,check_run\nqa,Test,subagent approval,waiting,15,cto,private-marker";
  sheets.saved({path,etag:"s1",text});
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
  const { facts, rows, candidates, sheets } = await setup(Array(10).fill(doc("status: active")));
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
  sheets.saved({path:paths[0],etag:"s1",text});
  assert.deepEqual(await read({limit:1}),first);
  assert.deepEqual(reads,[paths[0]]);
  assert.equal((await read({limit:1,cursor:first.nextCursor})).rows[0].path,candidates[1].path);
});

test("a sheet warming during a query cannot advance the cursor past an unread project", async () => {
  const {facts, rows, candidates, sheets} = await setup(Array(10).fill(doc("status: active")));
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
    if (seen.length===1) sheets.saved({path,etag:"v",text});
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

test("2,000 rows in 80 pages visit candidates once and fetch only each page's properties", async () => {
  const { manifestPage } = await import("../src/workspaceStore/manifest.js");
  const { rows, sql, objects, facts } = await setup(Array.from({ length: 2000 }, (_, i) => doc("price: " + (2000 - i))));
  assert.ok(facts.linkIndexCurrent());
  objects.get = () => assert.fail("opened Markdown while paging a warm folder");
  const judge = { clearance: { scope: "private", names: new Set() }, parsed: { rules: [], overrides: new Map() }, sees: yes };
  const client = {
    rows: { manifest: fields => manifestPage(rows, fields, judge) },
    facts: fields => facts.queryNotes(fields, yes, yes),
  };
  const store = { objectReading: { scope: "private", names: [], home: "object", client } };
  const exec = sql.exec.bind(sql);
  const changes = () => exec("SELECT total_changes() AS n").toArray()[0].n;
  const before = changes();
  let inspected = 0, projected = 0, calls = 0;
  sql.exec = (statement, ...args) => {
    const result = exec(statement, ...args);
    calls++;
    if (statement.includes("FROM ws_rows")) inspected += result.toArray().length;
    if (statement.includes("FROM ws_facts")) projected += result.toArray().length;
    return result;
  };
  let cursor;
  for (let page = 0; page < 80; page++) {
    const result = await runNoteQuery(store, "private", folder, {
      where: { price: { gt: 0 } }, sort: { price: "asc" }, select: ["price"], limit: 25, cursor,
    }, judge.parsed);
    assert.deepEqual(result.rows?.map(row => Number(row.properties.price)), Array.from({length: 25}, (_, i) => page * 25 + i + 1));
    cursor = result.nextCursor;
    assert.equal(cursor === null, page === 79);
    if (!page) {
      assert.equal(inspected, 4000); // One manifest and one keyed fact pass.
      inspected = 0;
      calls = 0;
    }
  }
  assert.equal(inspected, 0, "continuations reread the folder");
  assert.equal(projected, 2000);
  assert.ok(calls <= 79 * 4, "more than four statements per continuation: " + calls);
  assert.equal(changes(), before);
});

test("a warm query checks access and identities again, including changes outside the visible page", async () => {
  const { ask, objects, candidates, sql } = await setup([doc("price: 1"), doc("price: 2"), doc("price: 3")]);
  const options = { where: { price: { gt: 0 } }, limit: 1 };
  const { page } = await ask(options);
  const more = { ...options, cursor: page.nextCursor };
  assert.deepEqual((await ask(more)).page.rows.map(r => r.noteId), [id(1)]);
  assert.equal((await ask(more, path => path !== candidate(2).path)).served, false);
  assert.equal((await ask(more, yes, candidates.slice(0, 2))).error, "stale_cursor");
  assert.equal((await ask(more, yes, [candidate(0), candidate(1), { ...candidate(2), noteId: id(3) }])).served, false);
  assert.equal((await ask({ ...more, select: [] })).error, "stale_cursor");
  assert.deepEqual((await ask(more)).page.rows.map(r => r.noteId), [id(1)]);
  await objects.put(key(2), doc("price: 0"));
  assert.equal((await ask(more)).error, "stale_cursor");
  const exec = sql.exec.bind(sql);
  sql.exec = (statement, ...args) => {
    if (statement.includes("total_changes")) throw Error("counter unavailable");
    return exec(statement, ...args);
  };
  const current = (await ask(options)).page.nextCursor;
  assert.deepEqual((await ask({ ...options, cursor: current })).page.rows.map(r => r.noteId), [id(1)]);
  await objects.put(key(1), doc("price: 0"));
  assert.equal((await ask({ ...options, cursor: current })).error, "stale_cursor");
});

test("aggregates use all matching visible rows, skip non-numbers, and never materialize result pages", async () => {
  const { ask, candidates } = await setup([
    doc("price: 10\ntype: book"), doc("price: -2\ntype: book"), doc("price: 3kg\ntype: book"),
    doc("price: 100\ntype: tool"), doc("context_encryption: v1\ntype: book\nprice: 100"), doc("price: 500\ntype: book"),
  ]);
  for (const [op, value] of Object.entries({ count: 3, sum: 8, avg: 4, min: -2, max: 10 })) {
    const aggregate = op === "count" ? { op } : { op, field: "price" };
    const result = await ask({ where: { type: "book" }, aggregate }, yes, candidates.slice(0, -1));
    assert.deepEqual(result.page, { kind: "noteQuery", rows: [], nextCursor: null, aggregate: value });
    const empty = await ask({ where: { type: "absent" }, aggregate });
    assert.equal(empty.page.aggregate, ["count", "sum"].includes(op) ? 0 : null);
  }
  const overflow = await setup([doc("n: 1e308"), doc("n: 1e308")]);
  assert.equal((await overflow.ask({ aggregate: { op: "sum", field: "n" } })).error, "aggregate_overflow");
});

test("query manifest entries are rejudged, including after a rolled back row and a later committed move", async () => {
  const { manifestPage } = await import("../src/workspaceStore/manifest.js");
  const { rows, sql, ask } = await setup([doc("price: 1"), doc("price: 2")]);
  const judge = { clearance: { scope: "private", names: new Set() }, parsed: { rules: [], overrides: new Map() } };
  const paths = (sees = yes) => manifestPage(rows, { folder, depth: 1, queryStamp: true }, { ...judge, sees }).entries.map(r => r.path);
  const [a, b] = [candidate(0).path, candidate(1).path];
  assert.deepEqual(paths(), [a, b]);
  assert.deepEqual(paths(r => r.path !== b), [a]);
  const query = { limit: 1 };
  const cursor = (await ask(query)).page.nextCursor;
  const move = path => rows.put([{ id: "1", noteId: id(1), path, kind: "file", at: 2 }]);
  sql.exec("SAVEPOINT move");
  move("products/rolled-back.md");
  assert.deepEqual(paths(), [a, "products/rolled-back.md"]);
  sql.exec("ROLLBACK TO move");
  sql.exec("RELEASE move");
  assert.deepEqual((await ask({ ...query, cursor })).page.rows.map(row => row.path), [b]);
  move("products/committed.md");
  assert.deepEqual(paths(), [a, "products/committed.md"]);
  assert.equal((await ask({ ...query, cursor })).served, false);
});

test("exhausting the manifest budget is explicit and an authorized empty folder aggregates without a facts call", async () => {
  const privacy = { rules: [], overrides: new Map() };
  const client = {
    rows: { manifest: async fields => {
      assert.equal(fields.surface, "mcp");
      return { error: "query_budget_exceeded" };
    } },
    facts: async () => assert.fail("unnecessary facts call"),
  };
  const store = { objectReading: { scope: "team", names: [], home: "object", client } };
  const ask = aggregate => runNoteQuery(store, "team", folder, { aggregate }, privacy);
  assert.deepEqual(await ask({ op: "count" }), { error: "query_budget_exceeded" });
  client.rows.manifest = async () => ({ served: true, entries: [], cursor: null });
  assert.equal((await ask({ op: "count" })).aggregate, 0);
  assert.equal((await ask({ op: "min", field: "price" })).aggregate, null);
});

test("cold retries resume the unfinished batch and invalidate progress on a body change", async () => {
  const { ask, sql, objects } = await setup(Array.from({ length: 500 }, (_, i) => doc("price: " + i)));
  const exec = sql.exec.bind(sql);
  let inspected = 0;
  sql.exec = (statement, ...args) => {
    const result = exec(statement, ...args);
    if (statement.includes("LEFT JOIN ws_facts")) inspected += result.toArray().length;
    return result;
  };
  const sum = { aggregate: { op: "sum", field: "price" } };
  for (let run = 0; run < 4; run++) assert.deepEqual(await ask(sum), { served: true, error: "retry_query" });
  assert.equal((await ask(sum)).page.aggregate, 124750);
  assert.ok(inspected <= 500 + 4 * 64, "cold retry read " + inspected + " candidates");

  sql.exec("UPDATE ws_facts SET etag = ''");
  const options = { sort: { price: "desc" }, limit: 1 };
  assert.equal((await ask(options)).error, "retry_query");
  await objects.put(key(0), doc("price: 1000"));
  let page;
  for (let run = 0; run < 5 && !page; run++) page = (await ask(options)).page;
  assert.equal(page.rows[0].noteId, id(0));
  assert.equal(page.rows[0].properties.price, "1000");
});

test("the initial manifest bounds raw rows and extra front lookups without exposing a partial page", async () => {
  const { manifestPage, MANIFEST_PAGE_ENTRIES } = await import("../src/workspaceStore/manifest.js");
  const { rows } = await setup(Array(12).fill(doc("name: test")));
  assert.equal(rows.filesWithin("products/", 1, null, 11), null);
  assert.equal(rows.filesWithin("products/", 1, null, 12).length, 12);
  const deep = ["0.md", "1.md", "2.md", "3.md", "about.md"];
  rows.put(deep.map((name, i) => ({
    id: "d" + i, path: "shelf/a/" + name, noteId: id(90 + i), kind: "file", at: 1,
  })));
  assert.equal(rows.filesWithin("shelf/", 1, null, 4), null);
  assert.ok(rows.filesWithin("shelf/", 1, null, 10).some(row => row.path === "shelf/a/about.md"));
  rows.filesWithin = (prefix, depth, after, budget) => {
    assert.equal(budget, MANIFEST_PAGE_ENTRIES);
    return null;
  };
  const read = scope => manifestPage(rows, { folder, depth: 1, queryStamp: true }, {
    clearance: { scope, names: new Set() }, parsed: { rules: [], overrides: new Map() }, sees: yes,
  });
  assert.deepEqual(read("private"), { served: true, error: "query_budget_exceeded" });
  assert.deepEqual(read("team"), { served: true, entries: [], cursor: null });
});

test("explicit path references use the authorized sources' link index, including after a body edit", async () => {
  const linksTo = "people/ada.md";
  const { ids, objects, ask, candidates } = await setup([
    doc("status: done") + " [Ada](../people/ada.md)",
    doc("status: open") + " [[people/ada]]",
    doc("status: open") + " [[ada]]",
    doc("status: open") + " [[people/bob]]",
  ]);
  assert.deepEqual(await ids({ linksTo }), [id(0), id(1)]);
  assert.deepEqual(await ids({ linksTo, where: { status: "open" } }), [id(1)]);
  assert.equal((await ask({ linksTo, aggregate: { op: "count" } })).page.aggregate, 2);
  assert.equal((await ask({ linksTo }, () => false)).served, false);
  const first = await ask({ linksTo, limit: 1 });
  assert.equal((await ask({ linksTo: "people/bob.md", cursor: first.page.nextCursor })).error, "stale_cursor");
  assert.deepEqual((await ask({ linksTo }, yes, candidates.slice(1))).page.rows.map(r => r.noteId), [id(1)]);
  await objects.put(key(1), doc("status: done"));
  assert.deepEqual(await ids({ linksTo }), [id(0)]);
});

test("a diagnosis page reads permitted current sheet text in batches", async () => {
  const { ask, sql, rows, sheets, candidates } = await setup(Array(64).fill(doc("status: active")));
  const text = "id,step,state,estimate_min\nt,Build,active,30";
  for (const [i, row] of candidates.entries()) {
    const path = row.path.replace(/\.md$/, ".lifecycle.csv");
    rows.put([{ id: "sheet" + i, noteId: id(100 + i), kind: "file", path, at: 10, etag: "v1" }]);
    sheets.saved({ path, etag: "v1", text });
    row.sheetVisible = true;
  }
  const options = { diagnose: true, select: [], limit: 32 };
  const sees = path => path !== "products/33.lifecycle.csv";
  const { page } = await ask(options, sees);
  const exec = sql.exec.bind(sql);
  let calls = 0;
  sql.exec = (statement, ...args) => {
    calls++;
    assert.ok(!JSON.stringify(args).includes("products/33.lifecycle.csv"));
    return exec(statement, ...args);
  };
  const next = await ask({ ...options, cursor: page.nextCursor }, sees);
  assert.equal(next.page.rows[0].diagnosis.total, 30);
  assert.equal(next.page.rows[1].diagnosis.state, "unavailable");
  // The sheets, their versions, the app's switch and their rows: as many for one sheet as for 32.
  assert.ok(calls <= 5, "read 32 diagnoses in " + calls + " statements");
});

test("a references query refuses excessive link work without returning a partial result", async () => {
  const links = Array.from({ length: 1700 }, (_, i) => "[[people/" + i + "]]").join(" ");
  const { ask } = await setup(Array(5).fill(links));
  const query = { linksTo: "people/1.md", limit: 1 };
  // Two notes per cold repair. The independent 8,192-link lookup budget
  // spans retries, so the last note still fails the complete query.
  for (let i = 0; i < 2; i++) assert.deepEqual(await ask(query), { served: true, error: "retry_query" });
  assert.deepEqual(await ask(query), { served: true, error: "too_many_links" });
  assert.equal((await ask({ limit: 1 })).page.rows.length, 1);
});

test("repeat measurement distinguishes re-reading the same authorized page from using a cursor", async () => {
  const { facts, candidates, objects } = await setup([doc("a: b"), doc("a: c")]);
  let repeats = 0;
  const page = (cursor, limit = 1) => facts.queryNotes({
    folder, candidates, query: { cursor, limit }, repeat: () => repeats++,
  }, yes, yes);
  const first = await page();
  await page(first.page.nextCursor);
  assert.equal(repeats, 0);
  await page(first.page.nextCursor);
  assert.equal(repeats, 1);
  await page(undefined, 2);
  await objects.put(key(1), doc("a: d"));
  await page(undefined, 2);
  assert.equal(repeats, 1);
});

test("generic query engines delegate app-specific normalization and enrichment", async () => {
  const { readFileSync } = await import("node:fs");
  for (const file of ["live/queryNotes.js", "workspaceStore/noteQuery.js"]) {
    const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /diagnoseProject|lifecycleCandidatesOf|sheetVisible|projectSheets|parseDuration|duration-ms|\/(projects|meetings)\//);
  }
});

test("a Projects app label grants no enrichment and existing diagnosis cursors keep working", async () => {
  const { ask, objects, candidates, rows } = await setup([doc("status: active"), doc("status: active")]);
  const { sha256Hex } = await import("../src/controlPlane/client.js");
  const options = { limit: 1, select: ["status"], app: "projects" };
  const path = folder + "/1.lifecycle.csv";
  rows.put([{ id: "sheet", noteId: id(5), kind: "file", path, at: 10, etag: "s1" }]);
  const visible = candidates.map(row => ({ ...row, sheetVisible: true }));
  const ordinary = await ask(options, yes, visible);
  assert.equal(Object.hasOwn(ordinary.page.rows[0], "diagnosis"), false);
  const legacy = candidates.map((row, i) => [row.noteId, row.path, objects.head(key(i)).etag, i === 1 ? "s1" : null]);
  const cursor = "1." + await sha256Hex(JSON.stringify([folder, {}, {}, options.select, legacy]));
  const next = await ask({ ...options, diagnose: true, cursor }, yes, visible);
  assert.deepEqual(next.missing, [{ path: candidate(1).path, etag: "s1" }]);
  assert.equal(next.page.rows[0].diagnosis.state, "unavailable");
  assert.equal((await ask({ ...options, diagnose: true, cursor }, p => p !== path, visible)).error, "stale_cursor");
});

test("the Projects adapter refuses unauthorized, off-page or excessive cold copies before the first read", async () => {
  const entries = [candidate(0), candidate(1), candidate(2)];
  const overrides = new Map(entries.map(row => [row.path, "team"]));
  overrides.set("products/0.lifecycle.csv", "team");
  overrides.set("products/1.lifecycle.csv", "team");
  let missing, reads = 0;
  const client = {
    rows: { manifest: async () => ({ served: true, entries, stamp: "current" }) },
    facts: async () => ({
      served: true, missing,
      page: { kind: "noteQuery", rows: [entries[0], entries[2]], nextCursor: null },
    }),
  };
  const store = {
    objectReading: { scope: "team", names: [], home: "object", client },
    get: async () => { reads++; return null; },
  };
  const load = () => runNoteQuery(store, "team", folder, { diagnose: true }, { rules: [], overrides });
  const request = i => ({ path: entries[i].path, etag: "v1" });
  for (missing of [[request(0), request(1)], [request(0), request(2)], Array(9).fill(request(0))]) {
    assert.deepEqual(await load(), { error: "note_query_unavailable" });
  }
  assert.equal(reads, 0);
});
