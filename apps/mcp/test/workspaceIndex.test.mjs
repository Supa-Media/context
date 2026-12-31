import { ENABLEMENT_KEY, projectsOnFile } from "./helpers/projectsOn.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { handleIndex, INDEX_PATH } from "../src/apps/indexes.js";
import { defineApp, noteViewQuery } from "../../../packages/sdk/app.js";
import { projectDirectoryIndex } from "../../../packages/projects/workspace.js";
import { projectsApp } from "../../../packages/projects/manifest.js";
import { workspaceIndex } from "../../../packages/sdk/workspaceIndex.js";

const key = { app: "projects", index: "workspace", version: 1 };
const session = { scope: "team", scopes: ["context:read"] };
const request = body => new Request("https://gateway.test" + INDEX_PATH, { method: "POST", body: JSON.stringify(body) });

test("workspace indexes must be declared and cannot masquerade as a local projection", () => {
  assert.deepEqual(projectDirectoryIndex.request, key);
  assert.throws(() => workspaceIndex(projectsApp, "list"));
  assert.throws(() => workspaceIndex(projectsApp, "missing"));
  assert.throws(() => defineApp({ ...projectsApp, views: [{id: "all", index: "workspace"}] }));
  assert.throws(() => noteViewQuery(projectsApp, "workspace"));
});

test("an invalid, oversized, unauthorized or stale lookup never reaches storage", async () => {
  const store = new Proxy({}, { get() { assert.fail("unexpected storage access"); } });
  for (const [body, expected] of [[null, 400], [{...key, where: {}}, 400], [{...key, app:"other"}, 404],
    [{...key, index:"list"}, 404], [{...key, version:2}, 409], [{...key, index:"x".repeat(1100)}, 413]]) {
    assert.equal((await handleIndex(request(body), store, session)).status, expected);
  }
  assert.equal((await handleIndex(request(key), store, { scopes: [] })).status, 403);
});

test("the SDK refuses incomplete, over-budget and wrong-version answers without retrying", async () => {
  const body = { kind:"noteIndex", ...key, complete:true, notes:[] };
  for (const [status, response, reason] of [[403, {}, /refused/], [429, {}, /budget/], [413, {}, /budget/],
    [409, {error:"index_version_mismatch"}, /unavailable/], [200, {...body, complete:false}, /unavailable/],
    [200, {...body, index:"list"}, /unavailable/], [200, {...body, version:2}, /unavailable/],
    [200, {...body, partial:true}, /unavailable/], [200, {...body, missing:["a"]}, /unavailable/],
    [200, {...body, nextCursor:"more"}, /unavailable/], [200, {...body, error:"oops"}, /unavailable/],
    [200, {...body, notes:[{props:"猫".repeat(1024 * 1024)}]}, /budget/],
    [200, {...body, notes:Array(2001).fill({})}, /budget/]]) {
    let calls = 0;
    await assert.rejects(projectDirectoryIndex.read(async () => { calls++; return { status, body: response }; }), reason);
    assert.equal(calls, 1);
  }
  assert.equal(await projectDirectoryIndex.read(async () => ({ status:409, body:{error:"not_object"} })), null);
});

test("index response bytes include envelope, JSON escaping and separators", async () => {
  const body = { kind: "noteIndex", ...key, complete: true, notes: ["\n", ""] };
  body.notes[1] = "a".repeat(3 * 1024 * 1024 - JSON.stringify(body).length);
  const send = async () => ({ status: 200, body });
  assert.equal(await projectDirectoryIndex.read(send), body.notes);
  body.notes[1] += "a";
  await assert.rejects(projectDirectoryIndex.read(send), /budget/);
});

test("a cached index caller cannot read a removed or incompatible app", async () => {
  for (const [text, status] of [
    ['{"version":1,"disabled":["context-app-projects"],"enabled":[]}', 403],
    ['{"version":1,"apps":{"projects":{"schemaVersion":20}}}', 403],
    ["unreadable", 503],
  ]) {
    const keys = [];
    const store = { get: async key => { keys.push(key); return { text: async () => text }; } };
    assert.equal((await handleIndex(request(key), store, session)).status, status);
    assert.deepEqual(keys, [".context/plugins/enabled.json"]);
  }
});

test("workspace indexes require a closed selector, projection and stable ordering", () => {
  const descriptor = {
    id: "alerts", version: 1, scope: "workspace", fields: ["title", "status"],
    where: { field: "priority", op: "equals", value: "urgent" },
    orderBy: { field: "updatedAt", direction: "desc" }, include: [],
  };
  const define = changes => defineApp({ id: "alerts", name: "Alerts", schemaVersion: 1, version: "1.0.0", permissions: ["notes.read"], actions: [], indexes: [{ ...descriptor, ...changes }], views: [] });
  const declared = define({}).indexes[0];
  assert.ok(Object.isFrozen(declared.where) && Object.isFrozen(declared.orderBy) && Object.isFrozen(declared.include));
  for (const changes of [
    { where: { field: "id", op: "rawSql" } }, { where: { field: "name", op: "workspaceId" } },
    { where: { field: "status", op: "equals", value: false } },
    { where: { field: "status", op: "equals" } }, { where: { field: "status", op: "present", value: true } },
    { orderBy: { field: "body", direction: "asc" } }, { orderBy: { field: "path", direction: "up" } },
    { fields: ["*", "id"] }, { fields: ["__proto__"] }, { include: ["body"] }, { include: ["lifecycle", "lifecycle"] },
  ]) assert.throws(() => define(changes), /Invalid app manifest/);
  assert.equal(projectsApp.indexes[0].where.op, "workspaceId");
});

test("the gateway rechecks note and sheet grants and refuses partial or denied snapshots without fan-out", async () => {
  const { PRE_PARSED_RULES, PrivacyOverrides } = await import("../src/privacy/engine.js");
  const allowed = { path: "areas/a.md", props: "{}" };
  for (const [answer, status] of [
    [{ notes: [{ ...allowed, lifecycle: { path: "private/lifecycle.csv", text: "private" } }, { path: "private/b.md", props: "{}" }] }, 200],
    [{ notes: [allowed, allowed] }, 503], [{ partial: true, notes: [] }, 503], [{ missing: ["x"], notes: [] }, 503],
    [{ error: "query_budget_exceeded" }, 429], [{ notes: [{ ...allowed, props: "猫".repeat(1024 * 1024) }] }, 413],
  ]) {
    const calls = [];
    const client = { facts: async ask => { calls.push(ask); return { served: true, ...answer }; } };
    const store = {
      objectReading: { client, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1" },
      get: async name => name === "privacy.md" ? { [PRE_PARSED_RULES]: { rules: [{ prefix: "areas", vis: "team" }], overrides: new PrivacyOverrides() } } :
        name === ENABLEMENT_KEY ? { etag: "on", text: async () => projectsOnFile() } : null,
    };
    const response = await handleIndex(request(key), store, { ...session, grantedGroups: new Set() });
    assert.equal(response.status, status);
    if (status === 200) assert.deepEqual((await response.json()).notes, [allowed]);
    assert.deepEqual(calls.map(ask => ask.ask), ["workspaceIndex"]);
  }
});
