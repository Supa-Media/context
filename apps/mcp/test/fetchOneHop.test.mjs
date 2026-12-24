/**
 * A fetch of one note read beside the store's open (flag `mcp.fetch-one-hop`, `store/readAhead.js`): one trip to the
 * workspace object, `ws.open` carrying the read, instead of `ws.open` and then `ws.collab.read`. Production (MCP step
 * trace, run 51142242940, 2026-12-22): `obj:ws.open` p50 159 ms on every fetch, `obj:ws.collab.read` p50 176 ms in 65%.
 * Same answer flag on or off; a note the reader may not see is still answered as missing, with no body.
 *
 * Sabotage record (temporary local edits, reverted; each fails the named test):
 *   `readInObject` skips the held answer           -> "... one trip" (ws.collab.read asked again)
 *   `readInObject` serves the held answer for any path -> "... another note's path" (wrong body)
 *   `storeOrRefusal` never drops the read-ahead     -> "nothing asked or held for a session outlives the open"
 */
import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { storeOrRefusal } from "../src/http/mcpRoute.js";
import { decorateRequestStore } from "../src/http/requestStore.js";
import { callTool } from "../src/tools/dispatch.js";
import { translateFetch } from "../src/tools/v2/searchFetch.js";
import { openedFromObject } from "../src/store/objectBinding.js";
import { askReadAhead, fetchNotePath, FETCH_ONE_HOP_FLAG, holdReadAhead, readPathOf, takeReadAhead } from "../src/store/readAhead.js";
import { durableSqlite } from "./durableSqlite.mjs";

const ON = [FETCH_ONE_HOP_FLAG];

async function fixture() {
  const ops = [];
  const workspaceId = "ws_fixture";
  const notes = {
    "index.md": "# Fixture\n\nA local workspace.",
    "areas/ops/plan.md": "# Plan\n\nRun the local fixture.",
    "areas/ops/other.md": "# Other\n\nA second note.",
    "owners/secret.md": "# Secret\n\nOwners only words.",
  };
  const privacy = {
    etag: "m.1", accessVersion: 1, notes: [],
    folders: [{ prefix: "areas", visibility: "team" }, { prefix: "owners", visibility: "private" }],
  };
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => workspaceId },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const env = {
    GATEWAY_SECRET: "fixture-only-secret-not-for-deployment",
    BENCH_WORLD_BUCKETS: () => ({ get: async () => null, head: async () => null, list: async () => ({ objects: [], truncated: false }) }),
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get(name) {
        assert.equal(name, `workspace:${workspaceId}`);
        return {
          async fetch(request) {
            const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call")));
            const body = op === "ws.open" ? await request.clone().json() : null;
            ops.push({ op, read: body?.read?.path ?? null });
            return await object.fetch(request);
          },
        };
      },
    },
  };
  const object = new WorkspaceStore(state, env);
  const raw = object.ready();
  raw.rows.pinWorkspace(workspaceId);
  raw.rows.put(["areas", "areas/ops", "owners"].map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  for (const [index, [path, body]] of Object.entries(notes).entries()) {
    const noteId = "0199a000-0000-7000-8000-" + String(index + 1).padStart(12, "0");
    const storageKey = `notes/${noteId}.md`;
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{ id: `row-${index}`, path, noteId, storageKey, etag, uploaded: Date.now(), size: body.length, kind: "file", at: 2 }]);
  }
  raw.rows.putRules(privacy, "member");
  raw.rows.setHome("object");
  raw.rows.setEncryption("none");
  raw.members.put("members", [{ userId: "user_fixture", personalWorkspaceId: "personal_fixture", role: "editor", groups: [], at: 1 }]);
  raw.members.setHome("object");
  raw.rows.markBackfilled(1);
  workspaceClient(env, workspaceId);
  const miss = async () => {
    throw new Error("Unexpected control-plane fallback");
  };
  const control = {
    privacyAuthority: () => ({ rules: privacy }),
    getStorageBinding: miss,
    noteIdLookup: miss, noteIdWrote: miss, noteIdAdopt: miss, noteIdRemoved: miss,
    readTreeManifest: miss, readTreeFacts: miss,
    botHooks: async () => ({}),
  };
  const session = {
    workspaceId, workspaceSlug: "fixture", scopes: ["context:read", "context:write"], accessToken: "fixture",
    actorUserId: "user_fixture", scope: "team", role: "editor", grantedGroups: [], workspaceKind: "shared",
    grantId: "grant_plain", actorClientId: "fixture_reader",
  };
  const pending = await openedFromObject(session, env, control);
  assert.equal(pending.reason, "none_kept");
  const kept = await pending.keep({
    binding: {
      workspaceId, status: "active", provider: "r2", endpoint: "https://fixture.invalid", bucket: "fixture",
      accountId: "fixture", accessKeyId: "fake", secretAccessKey: "fake", notesHome: "object", notesBackfilledAt: 1,
    },
    privacy, idLayout: "keys", keyed: true, encryptionKey: null, rotation: null, managedEncryption: null,
  });
  assert.equal(kept.kept, true);
  return async function fetch(id, flags, { requestSession = { ...session, flags }, toolId = id } = {}) {
    ops.length = 0;
    const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id } } };
    const store = await storeOrRefusal(requestSession, env, control, body);
    assert.ok(!(store instanceof Response));
    const deferred = [];
    decorateRequestStore(store, {
      session: requestSession, controlPlane: control, env, ctx: { waitUntil: (work) => deferred.push(work) },
      request: new Request("https://gateway.invalid/mcp"), origin: "https://gateway.invalid",
    });
    Object.defineProperty(store, "actor", { value: { workspaceId, grantId: "grant_plain", name: "@fixture", userId: session.actorUserId, clientId: "fixture_reader" } });
    const tool = translateFetch({ id: toolId });
    const result = await callTool(tool.name, tool.arguments, store, "team", { session: requestSession });
    await Promise.all(deferred);
    const text = result.content?.map((part) => part.text).join("\n") ?? "";
    return { text, isError: result.isError === true, ops: ops.map((o) => o.op), read: ops.find((o) => o.op === "ws.open")?.read ?? null, session: requestSession };
  };
}

const stamp = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
const same = (text) => text.replace(stamp, "").split("\n").filter((line) => !line.endsWith(" — just now")).join("\n");

test("a fetch of one note reads it beside the open: one trip, the same answer", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected external fetch"); });
  const fetch = await fixture();
  const off = await fetch("areas/ops/plan.md", []);
  const on = await fetch("areas/ops/plan.md", ON);
  assert.match(off.text, /Run the local fixture\./);
  assert.equal(same(on.text), same(off.text));
  assert.equal(off.read, null);
  assert.ok(off.ops.includes("ws.collab.read"), JSON.stringify(off.ops));
  assert.equal(on.read, "areas/ops/plan.md");
  assert.ok(!on.ops.includes("ws.collab.read"), JSON.stringify(on.ops));
  assert.equal(on.ops.filter((op) => op === "ws.open").length, 1);
});

test("a note the reader may not see is answered as missing, with no body, flag on or off", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected external fetch"); });
  const fetch = await fixture();
  const off = await fetch("owners/secret.md", []);
  const on = await fetch("owners/secret.md", ON);
  assert.doesNotMatch(on.text, /Owners only words/);
  assert.doesNotMatch(off.text, /Owners only words/);
  assert.equal(same(on.text), same(off.text));
  const absent = await fetch("areas/ops/none.md", ON);
  const absentOff = await fetch("areas/ops/none.md", []);
  assert.equal(same(absent.text), same(absentOff.text));
});

test("the held read is used only by a read of the same path", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected external fetch"); });
  const fetch = await fixture();
  // The body names one note, the tool reads another: the held answer is not served for it.
  const crossed = await fetch("areas/ops/plan.md", ON, { toolId: "areas/ops/other.md" });
  assert.match(crossed.text, /A second note\./);
  assert.doesNotMatch(crossed.text, /Run the local fixture/);
  assert.ok(crossed.ops.includes("ws.collab.read"), JSON.stringify(crossed.ops));
});

test("nothing asked or held for a session outlives the open", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected external fetch"); });
  const fetch = await fixture();
  const { session } = await fetch("areas/ops/plan.md", ON);
  assert.equal(readPathOf(session), null);
  assert.equal(takeReadAhead(session), null);
  // Held answers are taken once.
  holdReadAhead(session, "a.md", { served: true });
  assert.deepEqual(takeReadAhead(session), { path: "a.md", answer: { served: true } });
  assert.equal(takeReadAhead(session), null);
  // A store that never opens (no token: refused before the object is asked) leaves nothing asked behind either.
  const refused = { ...session, accessToken: "" };
  const answer = await storeOrRefusal(refused, {}, {}, { method: "tools/call", params: { name: "fetch", arguments: { id: "areas/ops/plan.md" } } });
  assert.ok(answer instanceof Response);
  assert.equal(readPathOf(refused), null);
  // Off for a session without the flag.
  const plain = {};
  askReadAhead(plain, { method: "tools/call", params: { name: "fetch", arguments: { id: "a.md" } } });
  assert.equal(readPathOf(plain), null);
});

test("only a bare fetch of a Markdown note path is read ahead", () => {
  const call = (args, name = "fetch", method = "tools/call") => ({ jsonrpc: "2.0", id: 1, method, params: { name, arguments: args } });
  assert.equal(fetchNotePath(call({ id: "projects/x/about.md" })), "projects/x/about.md");
  assert.equal(fetchNotePath(call({ id: "index.md" })), "index.md");
  assert.equal(fetchNotePath(call({ id: "projects/x/about.md", args: { mail: true } })), null);
  assert.equal(fetchNotePath(call({ id: "projects/x/about.md", context: "@other" })), null);
  assert.equal(fetchNotePath(call({ id: "projects/x/" })), null);
  assert.equal(fetchNotePath(call({ id: "email:a@b/1.md" })), null);
  assert.equal(fetchNotePath(call({ id: " index.md" })), null);
  assert.equal(fetchNotePath(call({ id: "/index.md" })), null);
  assert.equal(fetchNotePath(call({ id: "a/../b.md" })), null);
  assert.equal(fetchNotePath(call({ id: "a//b.md" })), null);
  assert.equal(fetchNotePath(call({ id: "index.md" }, "search")), null);
  assert.equal(fetchNotePath(call({ id: "index.md" }, "fetch", "tools/list")), null);
  assert.equal(fetchNotePath([call({ id: "index.md" })]), null);
});
