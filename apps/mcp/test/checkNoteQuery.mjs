// Runs against the authenticated SDK and MCP gateway fixture in noteWriteRoute.test.mjs.
import assert from "node:assert/strict";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { createDataClient, queryNotes } from "../../../packages/sdk/index.js";

export async function checkNoteQuery({ world, send, answer, PWID, USER, SLUG, SECRET_KEY, open, stored, save, TODO_KEY }) {
  const products = [
    ["apple.md", "10"], ["bean/about.md", "2"], ["bread.md", "10"], ["box.md", "100"],
    ["bean/tasks.md", "1"], ["about.md", "3"], ["bad.md", "free"], ["none.md", ""],
  ];
  const rows = products.map(([name], i) => {
    const noteId = "0199a000-0000-7000-8000-00000000001" + i;
    return { id: "product-" + i, path: "areas/" + name, kind: "file", at: 5 + i, storageKey: "notes/" + noteId + ".md", noteId, etag: "initial" };
  });
  const notes = Object.fromEntries(rows.map(({ storageKey }, i) =>
    [storageKey, "---\nprice: " + products[i][1] + "\namount: 1e308\nlabel: current etag example\ntags: [sale, organic]\n---\nBody"]));
  notes[rows[0].storageKey] += " [[people/ada]]";
  notes[SECRET_KEY] = "---\nprice: 0\n---\nPrivate [[people/ada]]";
  const w = await world({ clientName: "ChatGPT", aiGrant: "query-reader", rows, notes, scopes: ["context:read", "context:private"] });
  w.env.APP_ORIGIN = "https://app.context.test";
  const store = w.object.store;
  store.facts = workspaceFacts(store.sql, store.objects);
  const role = async role => {
    store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role, groups: [], at: 1 }]);
    await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "shared", role, groups: [], at: 1 }]);
  };
  await role("editor");
  await workspaceClient(w.env, PWID).mail.bind({ grantId: "query-reader", bot: "reader", name: "Reader" });
  store.areaRoutines = { inbox: { counts: () => [] } };
  const query = { where: { price: { lt: 50 } }, sort: { price: "asc" }, limit: 2, select: ["price", "label"] };
  const rpc = async params => {
    const res = await send(w, "/@" + SLUG + "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params }, w.aiToken);
    return (await res.json()).result;
  };
  const post = async (path, body) => answer(await send(w, "/@" + SLUG + path, body));
  const raw = await post("/files/folder-notes", { folder: "areas", query });
  assert.equal(raw.status, 200, JSON.stringify(raw.body));
  const table = createDataClient(async (path, body) => (await post(path, body)).body).table("areas/");
  async function both(options) {
    const page = await table.query(options);
    const mcp = await rpc(queryNotes.mcp({ folder: "areas", ...options }));
    assert.ok(!mcp.isError, JSON.stringify(mcp));
    assert.deepEqual(mcp.structuredContent, page);
    assert.deepEqual(JSON.parse(mcp.content[0].text), page);
    assert.ok(mcp.content.slice(1).some(block => block.text.includes("waiting for reader")));
    return page;
  }
  // Only the four visible numeric prices contribute. Deeper notes and the
  // folder's own front matter do not count, and neither does the private row.
  for (const [op, expected] of [["sum", 122], ["avg", 30.5], ["min", 2], ["max", 100]]) {
    const page = await both({ aggregate: { op, field: "price" } });
    assert.deepEqual(page, { kind: "noteQuery", rows: [], nextCursor: null, aggregate: expected });
  }
  assert.equal((await both({ where: query.where, aggregate: { op: "count" } })).aggregate, 3);
  assert.equal(await table.count({ where: query.where }), 3);
  assert.equal(await table.aggregate({ op: "min", field: "price" }, { where: { price: -1 } }), null);
  assert.equal(await table.aggregate({ op: "sum", field: "price" }, { where: { price: -1 } }), 0);
  const overflow = { aggregate: { op: "sum", field: "amount" } };
  const tooLarge = await post("/files/folder-notes", { folder: "areas", query: overflow });
  assert.equal(tooLarge.status, 422);
  assert.equal(tooLarge.body.error, "aggregate_overflow");
  assert.equal((await rpc(queryNotes.mcp({ folder: "areas", ...overflow }))).isError, true);
  const linksTo = "people/ada.md";
  assert.deepEqual((await both({ linksTo, select: [] })).rows.map(r => r.noteId), [rows[0].noteId]);
  const first = await both(query);
  const diagnosed = await both({ ...query, diagnose: true });
  assert.equal(diagnosed.rows[0].diagnosis.state, "unavailable");
  assert.deepEqual(first, raw.body);
  assert.deepEqual(first.rows.map(r => r.noteId), [rows[1].noteId, rows[0].noteId]);
  assert.deepEqual(first.rows[0].properties, { price: "2", label: "current etag example" });
  assert.ok(first.nextCursor);
  assert.deepEqual(Object.keys(first.rows[0]).sort(), ["noteId", "path", "properties"]);
  for (const value of [null, "", false]) {
    const bad = await rpc({ name: "fetch", arguments: { id: "areas/", args: { query: value } } });
    assert.equal(bad.isError, true);
  }
  const next = await both({ ...query, cursor: first.nextCursor });
  assert.deepEqual(next.rows.map(r => r.noteId), [rows[2].noteId]);
  assert.equal(next.nextCursor, null);
  const all = await both({ where: { tags: { contains: "sale" } }, sort: { price: "desc" } });
  assert.deepEqual(all.rows.map(r => r.properties.price), ["100", "10", "10", "2", "free", []]);
  assert.equal((await post("/files/folder-notes", { folder: "areas", query: { limit: 0 } })).status, 400);
  const refused = await rpc({ name: "fetch", arguments: { id: "areas/", args: { query: { where: { price: { unknown: 2 } } } } } });
  assert.equal(refused.isError, true);
  await store.objects.put(rows[3].storageKey, "---\nprice: 1\n---\n");
  assert.equal((await both(query)).rows[0].noteId, rows[3].noteId);
  const stale = await post("/files/folder-notes", { folder: "areas", query: { ...query, cursor: first.nextCursor } });
  assert.equal(stale.body.error, "stale_cursor");
  await role("owner");
  assert.equal((await both({ linksTo, aggregate: { op: "count" } })).aggregate, 2);
  assert.equal((await both({ where: query.where, aggregate: { op: "count" } })).aggregate, 5);
  assert.equal((await both({ aggregate: { op: "min", field: "price" } })).aggregate, 0);
  const owner = await both(query);
  assert.equal(owner.rows[0].path, "areas/secret.md");
  await role("editor");
  assert.equal((await post("/files/folder-notes", { folder: "areas", query: { ...query, cursor: owner.nextCursor } })).body.error, "stale_cursor");
  assert.equal(await table.count({ where: query.where }), 4);
  assert.ok(!(await both(query)).rows.some(r => r.path === "areas/secret.md"));
  // Add a cheaper note, then raise the previous lowest price between the
  // manifest and its facts. A complete, empty answer was never true.
  const original = w.object.fetch;
  let changed = false;
  w.object.fetch = async request => {
    const op = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op;
    if (op === "ws.facts" && !changed) {
      changed = true;
      const noteId = "0199a000-0000-7000-8000-000000000099";
      const storageKey = "notes/" + noteId + ".md";
      store.rows.put([{ id: "new", path: "areas/new.md", kind: "file", at: 80, noteId, storageKey }]);
      await store.objects.put(storageKey, "---\nprice: 0\n---\n");
      await store.objects.put(rows[3].storageKey, "---\nprice: 100\n---\n");
    }
    return original(request);
  };
  const cheapest = { where: { price: { lt: 2 } } };
  assert.equal((await post("/files/folder-notes", { folder: "areas", query: cheapest })).body.error, "retry_query");
  assert.ok(changed);
  assert.deepEqual((await both(cheapest)).rows.map(row => row.path), ["areas/new.md"]);

  const { sdkBudget } = await import("../src/workspaceStore/sdkBudget.js");
  const { meteredSql } = await import("../src/observability/sqlMeter.js");
  for (const op of ["manifest", "facts"]) {
    const points = [];
    const meter = meteredSql({ exec: () => ({ rowsRead: 200000, rowsWritten: 0 }) });
    store.sdkBudget = sdkBudget(meter, point => points.push(point), () => 0);
    store.sdkBudget.query(op, "app", () => meter.sql.exec("prior"));
    const denied = await post("/files/folder-notes", { folder: "areas", query });
    assert.equal(denied.status, 429);
    assert.deepEqual(denied.body, { error: "query_budget_exceeded" });
    const result = await rpc(queryNotes.mcp({ folder: "areas", ...query }));
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /query_budget_exceeded/);
    assert.deepEqual(points.filter(p => p.denied).map(p => p.surface), ["app", "mcp"]);
  }
  await checkPropertyBudget({ world, send, save, open, stored, SLUG, TODO_KEY });
}

async function checkPropertyBudget({ world, send, save, open, stored, SLUG, TODO_KEY }) {
  const { sdkBudget } = await import("../src/workspaceStore/sdkBudget.js");
  const { meteredSql } = await import("../src/observability/sqlMeter.js");
  const { propertyEdit } = await import("../../../packages/sdk/propertyEdit.js");
  const path = "todo.md";
  const initial = "---\nstatus: ready\n---\n# Plan";
  const w = await world({ notes: { [TODO_KEY]: initial } });
  const opened = (await open(w, path)).body;
  const desired = propertyEdit.apply(initial, [["status", "done"]]).text;
  const edit = () => save(w, { path, text: desired, onlyCurrent: true, expectedEtag: opened.etag, expectedNoteId: opened.noteId });
  const rpc = async params => {
    const res = await send(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params }, w.aiToken);
    return (await res.json()).result.content[0].text;
  };
  const placed = /etag: (\S+)/.exec(await rpc({ name: "read_note", arguments: { path } }))[1];
  const cmd = propertyEdit.mcp(path, placed, [["status", "paused"]]);
  const points = [];
  let now = 0;
  const meter = meteredSql({ exec: () => ({ rowsRead: 0, rowsWritten: 100000 }) });
  const budget = sdkBudget(meter, p => points.push(p), () => now);
  w.object.store.sdkBudget = budget;
  await budget.save("app", measure => measure(() => meter.sql.exec("prior save")));
  points.length = 0;
  assert.equal((await edit()).status, 429);
  assert.match(await rpc(cmd), /write_budget_exceeded/);
  assert.deepEqual(points.map(p => [p.surface, p.denied]), [["app", true], ["mcp", true]]);
  assert.equal(await stored(w, TODO_KEY), initial);
  assert.equal((await open(w, path)).body.etag, opened.etag);
  now += 120000;
  assert.equal((await edit()).status, 200);
  assert.match(await rpc(cmd), /conflict/);
  assert.equal(await stored(w, TODO_KEY), desired);
}
