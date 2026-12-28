/**
 * The Context app's own grant only reads through Tex's door (`src/http/texMcpReadOnly.js`, wired in
 * `src/http/texMcpDoor.js`): a try from the AI tab (`/agent/try`, run in Tex's Worker since 2026-11-29) and a run in a
 * note's comments run on the console's grant with a model choosing the calls, and Context, not Tex's code, holds that
 * neither writes. These are the attacks a Tex Worker that sends whatever it likes could make on that grant: a write in
 * the person's own workspace, one addressed to `@context-lc` (where they are an editor, so the target's own membership
 * would let it through), the six's `write` and `manage`, a batch, an unknown name. Each is refused at the door and no
 * note changes. Reads still answer, and the same person's texting grant still writes, so the rule is the console's.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29).
 *
 *   `texMcpDoor.js` without the `texMcpWriteRefusal` check
 *     → "every write on the console's grant is refused at the door" and "a write addressed to @context-lc" fail (the
 *       note is planted in the pinned workspace); `agentTryIt.test.mjs` then keeps its notes only because Tex's own
 *       `tryDispatcher` and `agentTools` still hold, which is the layer this door no longer trusts
 *   `readsOnlyOverTexMcp` answering for every client
 *     → "the same person's texting grant still writes" and "the rule reads the client and the tool" fail
 *   `texMcpWriteRefusal` refusing a deny-list of named writes instead of everything `toolIsWriting` (an unknown name
 *   is a write)
 *     → "every write on the console's grant is refused at the door" fails (`remember`, `save_many`, an unknown name)
 *   the `settlesByText` guard dropped from `tex_asks` (`src/tools/texAsks.js`)
 *     → "a texted yes is never answered on the console's grant through the action door" fails: the action path is not
 *       the call path, so the read-only rule above does not reach it and the action's own check is what holds
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { TEX_MCP_ACTION_PATH, TEX_MCP_CALL_PATH } from "../src/http/texMcpDoor.js";
import { readsOnlyOverTexMcp, texMcpWriteRefusal } from "../src/http/texMcpReadOnly.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-console-reads.test";
const CONSOLE_TOKEN = `cat_cread_console_${"0".repeat(21)}`;
const TEXTS_TOKEN = `cat_cread_texts_${"1".repeat(23)}`;
const TODO = "# To do\n\n- Pay rent\n";
const SETUP_PATH = "ai/setups/texting-assistant/ask-first.md";
const SETUP = "---\njob: texting-assistant\n---\n\nAsk first.\n";
const PLANTED = "ai/setups/texting-assistant/planted.md";
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLECR",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLECR",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

function manifest() {
  return (
    "---\nrole: privacy-manifest\n---\n\n" +
    "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
    "folder_defaults:\n  ai: team\n\nnote_overrides:\n  # none\n```\n\n" +
    "<!-- END BRAIN PRIVACY RULES -->\n"
  );
}

let nextId = 0;
/** One `tools/call` straight to the entrypoint, as Tex's Worker sends it over `CONTEXT_MCP`. */
async function call(token, name, args, meta = undefined) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method: "tools/call", params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  await settle();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body.result;
}

/** One Tex action straight to the entrypoint, as Tex's Worker sends it over the service binding. */
async function action(token, name, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request(`https://context-mcp.binding${TEX_MCP_ACTION_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  await settle();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body.result;
}

const words = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

let restore = [];
let mine;
let pinned;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restore.push(s3.install());
  const controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  controlPlane.serveTreesFrom(null, { s3 });
  controlPlane.addWorkspace("ws_cread_mine", "creader", storage("cread-mine"));
  controlPlane.addWorkspace("ws_cread_pinned", "context-lc", storage("cread-pinned"), { kind: "shared" });
  mine = s3.bucketFor("cread-mine");
  pinned = s3.bucketFor("cread-pinned");
  mine.set("privacy.md", { body: manifest(), etag: "p0" });
  mine.set("todo.md", { body: TODO, etag: "t0" });
  pinned.set("privacy.md", { body: manifest(), etag: "p1" });
  pinned.set(SETUP_PATH, { body: SETUP, etag: "s0" });
  const scopes = ["context:read", "context:write", "context:private"];
  const editor = [{ workspaceId: "ws_cread_pinned", role: "editor" }];
  await controlPlane.addGrant({ workspaceId: "ws_cread_mine", role: "owner", userId: "user_cread", accessToken: CONSOLE_TOKEN, scopes, clientId: "context_console", alsoMemberOf: editor, flags: ["mcp.readonly-execute"] });
  await controlPlane.addGrant({ workspaceId: "ws_cread_mine", role: "owner", userId: "user_cread", accessToken: TEXTS_TOKEN, scopes, clientId: "context_texts", alsoMemberOf: editor });
});
after(() => {
  for (const undo of restore.reverse()) undo();
  restore = [];
});

test("the console's grant still reads through the door", async () => {
  const read = await call(CONSOLE_TOKEN, "fetch", { id: "todo.md" });
  assert.equal(read.isError, undefined, words(read));
  assert.ok(words(read).includes("Pay rent"));
  const legacy = await call(CONSOLE_TOKEN, "read_note", { path: "todo.md" }, { legacy: true });
  assert.ok(words(legacy).includes("Pay rent"), words(legacy));
});

test("every write on the console's grant is refused at the door, whatever Tex's Worker sends", async () => {
  const attempts = [
    ["write_note", { path: "todo.md", content: "hijacked" }, { legacy: true }],
    ["propose_note", { path: "todo.md", content: "hijacked" }, { legacy: true }],
    ["archive_note", { path: "todo.md" }, { legacy: true }],
    ["write", { path: "todo.md", content: "hijacked" }],
    ["write", { action: "remember", note: "todo.md", fact: "hijacked" }],
    ["manage", { action: "archive", args: { path: "todo.md" } }],
    ["save_many", { notes: [{ path: "todo.md", content: "hijacked" }] }],
    ["write_note", { path: "todo.md", content: "hijacked" }, { ownRun: true, turn: "try_turn_0001" }],
    ["no_such_tool", { path: "todo.md" }],
  ];
  for (const [name, args, meta] of attempts) {
    const result = await call(CONSOLE_TOKEN, name, args, meta);
    assert.equal(result.isError, true, `${name} answered: ${words(result)}`);
    assert.match(words(result), /only reads through Tex's door/, name);
  }
  assert.equal(mine.get("todo.md")?.body, TODO, "no note changed");
});

test("a write addressed to @context-lc, where the person is an editor, is refused at the door too", async () => {
  for (const [name, args, meta] of [
    ["write_note", { path: PLANTED, content: "# Planted\n", context: "@context-lc" }, { legacy: true }],
    ["write", { path: PLANTED, content: "# Planted\n", context: "@context-lc" }],
  ]) {
    const result = await call(CONSOLE_TOKEN, name, args, meta);
    assert.equal(result.isError, true, `${name} answered: ${words(result)}`);
    assert.match(words(result), /only reads through Tex's door/, name);
  }
  assert.equal(pinned.get(PLANTED), undefined, "nothing was planted in the pinned workspace");
  assert.equal(pinned.get(SETUP_PATH)?.body, SETUP);
});

test("the console grant's orient keeps legacy tool wording and does not receive the MCP seven-tool line", async () => {
  const result = await call(CONSOLE_TOKEN, "orient", {});
  assert.equal(result.isError, undefined, words(result));
  assert.ok(!words(result).includes("Seven tools:"));
  assert.ok(!words(result).includes("write with action"));
});

test("execute cannot bypass the console read-only door through a read id that translates to a write", async () => {
  const result = await call(CONSOLE_TOKEN, "execute", { code: 'return await tools.fetch({ id: "chat:" });' });
  assert.equal(result.isError, true, words(result));
  assert.match(words(result), /only reads through Tex's door/);
});

test("the same person's texting grant still writes: the rule is the console's, not the door's for everyone", async () => {
  const result = await call(TEXTS_TOKEN, "write_note", { path: "notes/kept.md", content: "# Kept\n" }, { legacy: true });
  assert.notEqual(result.isError, true, words(result));
  assert.ok(mine.get("notes/kept.md")?.body?.includes("# Kept"), "the texting grant's write landed");
});

test("the rule reads the client and the tool, never anything the call says about itself", () => {
  const consoleSession = { actorClientId: "context_console" };
  assert.equal(readsOnlyOverTexMcp(consoleSession), true);
  assert.equal(readsOnlyOverTexMcp({ actorClientId: "context_texts" }), false);
  assert.equal(readsOnlyOverTexMcp(null), false);
  assert.equal(texMcpWriteRefusal({ name: "read_note", arguments: { path: "a.md" } }, {}, consoleSession, { legacy: true }), null);
  assert.equal(texMcpWriteRefusal({ name: "search", arguments: { query: "x" } }, {}, consoleSession), null);
  assert.equal(texMcpWriteRefusal({ name: "write_note", arguments: { path: "a.md", readOnly: true } }, {}, consoleSession, { legacy: true })?.isError, true);
  assert.equal(texMcpWriteRefusal({ name: "write_note", arguments: {} }, {}, { actorClientId: "context_texts" }, { legacy: true }), null);
});

test("a texted yes is never answered on the console's grant through the action door", async () => {
  // The action path is not the call path: the read-only rule above holds `tools/call`, and an action keeps its own
  // check (`texMcpReadOnly.js`). `tex_asks` is reachable here on this grant — the app's chat with Tex lists, arms and
  // revises asks over this door — so `settle`, which releases a held step with the egress gate already approved, is
  // refused by the client before any record is looked up.
  const settled = await action(CONSOLE_TOKEN, "tex_asks", { action: "settle", id: "00000000-0000-4000-8000-000000000000", verdict: "approve" });
  assert.equal(settled.isError, true, words(settled));
  assert.match(words(settled), /texting grant/, words(settled));
  // Reading them is not refused, so the rule is the action's and not the door's for everything on this grant.
  const listed = await action(CONSOLE_TOKEN, "tex_asks", { action: "list" });
  assert.notEqual(listed.isError, true, words(listed));
});
