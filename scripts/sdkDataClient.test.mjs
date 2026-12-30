import assert from "node:assert/strict";
import test from "node:test";
import { createDataClient, queryNotes } from "../packages/sdk/queryNotes.js";

const result = () => ({
  kind: "noteQuery", rows: [{ path: "fruit/pear.md", noteId: "one", properties: { tags: ["sale"] } }], nextCursor: null,
});
const cursor = "1." + "f".repeat(64);
const edit = { path: "fruit/pear.md", etag: "opaque-version", changes: [["status", "sold"], ["tags", ["ripe"]]] };
const saved = { content: [{ type: "text", text: "written: fruit/pear.md" }] };

test("a client shares concurrent equivalent reads only within its grant and only while pending", async () => {
  let calls = 0;
  const send = async () => { calls++; return result(); };
  const a = createDataClient(send);
  const b = createDataClient(send);
  const where = { price: 2, color: "red" };
  const [first, second] = await Promise.all([
    a.table("fruit").query({ where }),
    a.table("fruit/").query({ where: { color: { eq: "red" }, price: 2 } }),
    b.table("fruit").query({ where }),
    a.table("fruit").query({ where, cursor }),
  ]);
  assert.equal(calls, 3);
  first.rows[0].properties.tags.push("private");
  assert.deepEqual(second, result());
  await a.table("fruit").query({ where });
  assert.equal(calls, 4);
});

test("batch requests validate every item before sending, deduplicate, preserve order and respect the global cap", async () => {
  const sent = [];
  const wait = Promise.withResolvers();
  const client = createDataClient(async (_, { folder }) => {
    sent.push(folder);
    await wait.promise;
    return { ...result(), rows: [{ path: folder + "/one.md" }] };
  });
  const rows = Array.from({ length: 8 }, (_, i) => ({ folder: "areas" + i }));
  for (const bad of [[], [...rows, rows[0]], [rows[0], { folder: ".bad" }], Array(2)]) {
    await assert.rejects(client.queryMany(bad), TypeError);
  }
  assert.equal(sent.length, 0);
  const batch = client.queryMany([...rows.slice(0, 6), rows[0]]);
  const more = client.queryMany(rows.slice(6));
  await assert.rejects(client.table("nine").query(), /busy/);
  await assert.rejects(client.queryMany([{ folder: "nine" }, rows[0]]), /busy/);
  client.invalidate();
  await assert.rejects(client.table("ten").query(), /busy/);
  wait.resolve();
  await Promise.all([assert.rejects(batch, /invalidated/), assert.rejects(more, /invalidated/)]);
  assert.equal(sent.length, 8);
  const again = await client.queryMany([rows[0], rows[1], rows[0]]);
  assert.deepEqual(again.map(p => p.rows[0].path), ["areas0/one.md", "areas1/one.md", "areas0/one.md"]);
  assert.equal(sent.length, 10);
});

test("a failed request can be called again and explicit errors do not trigger retries", async () => {
  let calls = 0;
  const table = createDataClient(async () => ++calls === 1 ? { error: "query_budget_exceeded" } : result()).table("fruit");
  await assert.rejects(table.query(), /query_budget_exceeded/);
  assert.equal(calls, 1);
  assert.deepEqual(await table.query(), result());
});

test("a saved view retains validated options only, and resumes under the restoring host's transport", async () => {
  const options = { where: { status: "open" }, sort: { price: "asc" }, select: ["price"] };
  const view = createDataClient(assert.fail).table("fruit/").view(options);
  options.select.push("other");
  const definition = JSON.parse(JSON.stringify(view));
  assert.deepEqual(definition, queryNotes.request({ folder: "fruit", ...options, select: ["price"] }));
  const client = createDataClient(async (path, request) => {
    assert.equal(path, "/files/folder-notes");
    assert.deepEqual(request, { ...definition, query: { ...definition.query, cursor } });
    return result();
  });
  assert.deepEqual(await client.view(definition).query(cursor), result());
  assert.throws(() => client.view({ ...definition, query: { cursor } }), TypeError);
  assert.throws(() => client.view({ ...definition, query: { folder: "other" } }), TypeError);
  assert.throws(() => client.view({ ...definition, query: undefined }), TypeError);
  assert.throws(() => client.view({ ...definition, grant: "other" }), TypeError);
});

test("one aggregate request, no auto-pagination and no partial count on older hosts", async () => {
  const sent = [];
  const table = createDataClient(async (_, request) => {
    sent.push(request);
    return { kind: "noteQuery", rows: [], nextCursor: null, aggregate: request.query.aggregate.op === "count" ? 5 : null };
  }).table("fruit");
  assert.equal(await table.count({ where: { color: "red" } }), 5);
  assert.equal(await table.aggregate({ op: "min", field: "stock" }), null);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].query, {
    where: { color: { eq: "red" } }, sort: {}, aggregate: { op: "count" }, limit: 1, select: [],
  });
  for (const answer of [result(), { ...result(), aggregate: 2 }, { ...result(), rows: [], aggregate: -1 },
    { ...result(), rows: [], aggregate: null }, { ...result(), rows: [], aggregate: 3, nextCursor: cursor }]) {
    await assert.rejects(createDataClient(async () => answer).table("fruit").count(), /unavailable/);
  }
  for (const bad of [null, { op: "count", field: "price" }, { op: "sum" }, { op: "avg", field: "" }, { op: "join" }]) {
    assert.throws(() => queryNotes.mcp({ folder: "fruit", aggregate: bad }), TypeError);
  }
  for (const bad of [{ limit: 2 }, { select: ["stock"] }, { cursor }, { sort: { stock: "asc" } }, { diagnose: true }]) {
    assert.throws(() => queryNotes.mcp({ folder: "fruit", aggregate: { op: "count" }, ...bad }), TypeError);
  }
  await assert.rejects(table.count({ folder: "other" }), TypeError);
  assert.equal(sent.length, 2);
});

test("one conditional save for duplicate edits, a single notification and no stale read after the save", async () => {
  const wait = Promise.withResolvers();
  const writes = [];
  const changes = [];
  const client = createDataClient(() => wait.promise, { save: async call => { writes.push(call); return saved; } });
  const pending = client.table("fruit").query();
  client.subscribe(() => { throw Error("a view failed to render"); });
  const stop = client.subscribe(event => changes.push(event));
  assert.deepEqual(await Promise.all([client.patch(edit), client.patch(edit)]), [saved, saved]);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], { name: "write", arguments: { action: "save", path: edit.path, expected_etag: edit.etag,
    args: { properties: [{ key: "status", value: "sold" }, { key: "tags", value: ["ripe"] }] } } });
  assert.deepEqual(changes, [{ type: "patch", path: edit.path }]);
  stop();
  client.invalidate();
  assert.equal(changes.length, 1);
  wait.resolve(result());
  await assert.rejects(pending, /invalidated/);
});

test("invalid patches never reach the transport, and conflicts surface without replay", async () => {
  let attempts = 0;
  const refusal = { isError: true, content: [{ type: "text", text: "conflict" }] };
  const client = createDataClient(assert.fail, { save: async () => { attempts++; return refusal; } });
  for (const bad of [{ etag: "" }, { path: "../secret.md" }, { changes: [] }, { changes: Array(33).fill(["a", "b"]) },
    { changes: [["visibility", "team"]] }, { changes: [["a", false]] }]) {
    await assert.rejects(client.patch({ ...edit, ...bad }), TypeError);
  }
  assert.equal(attempts, 0);
  await assert.rejects(client.patch(edit), e => e.cause === refusal);
  assert.equal(attempts, 1);
  await assert.rejects(createDataClient(assert.fail).patch(edit), /save/);
});

test("writes have bounded concurrency and a second distinct patch of the same note must wait", async () => {
  const wait = Promise.withResolvers();
  let sent = 0;
  const client = createDataClient(assert.fail, { save: async () => { sent++; return wait.promise; } });
  const a = client.patch(edit);
  await assert.rejects(client.patch({ ...edit, changes: [["status", "new"]] }), /busy/);
  const b = client.patch({ ...edit, path: "fruit/apple.md" });
  await assert.rejects(client.patch({ ...edit, path: "fruit/berry.md" }), /busy/);
  wait.resolve(saved);
  await Promise.all([a, b]);
  assert.equal(sent, 2);
});

test("multi-note patches validate before sending, limit concurrency and report every conflict once", async () => {
  const edits = Array.from({ length: 8 }, (_, i) => ({ ...edit, path: "fruit/" + i + ".md" }));
  const events = [];
  let sent = 0;
  let active = 0;
  let peak = 0;
  const refusal = { isError: true, content: [{ type: "text", text: "conflict" }] };
  const client = createDataClient(assert.fail, { save: async call => {
    sent++;
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return call.arguments.path === edits[1].path ? refusal : saved;
  } });
  client.subscribe(event => events.push(event));
  for (const invalid of [[], [edit, edit], [...edits, edit], [edit, { ...edits[0], changes: [] }]]) {
    await assert.rejects(client.patchMany(invalid), TypeError);
  }
  assert.equal(sent, 0);
  const batch = client.patchMany(edits);
  await assert.rejects(client.patch(edit), /busy/);
  await assert.rejects(client.patchMany([edit]), /busy/);
  const receipts = await batch;
  assert.equal(sent, 8);
  assert.equal(peak, 2);
  assert.deepEqual(receipts.map(r => r.status), edits.map((_, i) => i === 1 ? "rejected" : "fulfilled"));
  assert.equal(receipts[1].reason.cause, refusal);
  assert.deepEqual(events, [{ type: "batch", paths: edits.filter((_, i) => i !== 1).map(e => e.path) }]);
  assert.deepEqual(await client.patch(edit), saved);
});

test("explicit invalidation stops a batch before the next pair of edits", async () => {
  const wait = Promise.withResolvers();
  let sent = 0;
  const client = createDataClient(assert.fail, { save: async () => { sent++; return wait.promise; } });
  const pending = client.patchMany([edit, { ...edit, path: "apple.md" }, { ...edit, path: "cherry.md" }]);
  await Promise.resolve();
  client.invalidate();
  wait.resolve(saved);
  const receipts = await pending;
  assert.equal(sent, 2);
  assert.equal(receipts[2].status, "rejected");
  assert.match(receipts[2].reason.message, /invalidated/);
});

test("references request only identities from named folders, retaining each continuation separately", async () => {
  const sent = [];
  const client = createDataClient(async (path, body) => {
    sent.push(body);
    return { ...result(), nextCursor: body.folder === "fruit" ? cursor : null };
  });
  const target = "people/owner.md";
  const folders = ["fruit/", "orders"];
  for (const path of [undefined, "", "/owner.md", "../owner.md", "people/.owner.md", "@other/owner.md",
    "%2e%2e/x.md", ".private/owner.md", "people/owner.csv", "people//owner.md"]) {
    await assert.rejects(client.references({ path, folders }), TypeError);
    if (path !== undefined) assert.throws(() => queryNotes.mcp({ folder: "fruit", linksTo: path }), TypeError);
  }
  for (const invalid of [[], ["fruit", "@other"], Array(9).fill("fruit"), ["fruit", "fruit/"]]) {
    await assert.rejects(client.references({ path: target, folders: invalid }), TypeError);
  }
  assert.equal(sent.length, 0);
  const pages = await client.references({ path: target, folders, limit: 3 });
  assert.deepEqual(pages.map(({ folder, page }) => [folder, page.nextCursor]), [["fruit", cursor], ["orders", null]]);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].query, { linksTo: target, where: {}, sort: {}, select: [], limit: 3 });
  assert.deepEqual(sent[0].query, queryNotes.mcp({ folder: "fruit", linksTo: target, select: [], limit: 3 }).arguments.args.query);
});

test("invalidation inside a changing transport never shares that response with a newer read", async () => {
  let calls = 0;
  const wait = Promise.withResolvers();
  const client = createDataClient(async () => {
    if (++calls === 1) {
      client.invalidate();
      return wait.promise;
    }
    return { kind: "noteQuery", rows: [], nextCursor: null };
  });
  const table = client.table("fruit");
  const older = table.query();
  await Promise.resolve();
  const newer = table.query();
  wait.resolve(result());
  await assert.rejects(older, /invalidated/);
  assert.deepEqual((await newer).rows, []);
  assert.equal(calls, 2);
});

test("an unchanged receipt causes no refresh or further writes", async () => {
  const unchanged = { content: [{ type: "text", text: "nothing would change" }], structuredContent: { unchanged: true } };
  const events = [];
  const client = createDataClient(assert.fail, { save: async () => unchanged });
  client.subscribe(event => events.push(event));
  assert.deepEqual(await client.patch(edit), unchanged);
  assert.equal((await client.patchMany([edit]))[0].status, "fulfilled");
  assert.deepEqual(events, []);
});

test("workspace change notifications invalidate pending reads, coalesce paths and never replay requests", async () => {
  const pending = Promise.withResolvers();
  const calls = [];
  const client = createDataClient(async (_, body) => { calls.push(body); return pending.promise; }, { app: "areas" });
  const events = [];
  client.subscribe(event => events.push(event));
  const old = client.table("fruit").query();
  await Promise.resolve();
  client.changed(["fruit/apple.md", "fruit/apple.md"]);
  client.changed(["fruit/pear.md"]);
  pending.resolve(result());
  await assert.rejects(old, /query_invalidated/);
  assert.deepEqual(events, [{ type: "change", paths: ["fruit/apple.md", "fruit/pear.md"] }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].query.app, "areas");
  client.changed(["fruit/pear.md"]);
  client.invalidate();
  await Promise.resolve();
  assert.deepEqual(events.at(-1), { type: "invalidate" });
  assert.equal(events.length, 2);
});

test("oversized deltas trigger one broad refresh without retaining an incomplete list", async () => {
  const client = createDataClient(assert.fail);
  const events = [];
  client.subscribe(event => events.push(event));
  client.changed(Array.from({length: 101}, (_, i) => "items/" + i + ".md"));
  await Promise.resolve();
  assert.deepEqual(events, [{ type: "change", paths: null }]);
});
