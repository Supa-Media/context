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
