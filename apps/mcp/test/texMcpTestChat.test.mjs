/**
 * A Lab test chat's turn over Tex's door (`src/http/texMcpReadOnly.js`, wired in `texMcpDoor.js` and `texMcpBatch.js`).
 *
 * Since test chats moved into Tex's Worker (2026-11-30), a test turn reaches Context on the developer's own texting
 * grant, marked `_meta.testChat`, and Tex's Worker answers its writes in the test chat. Context holds that the mark
 * only narrows: on any grant, a marked call's writes are refused at the door, alone or in a batch, and Tex's actions
 * that keep the person's records are refused too. Reads still answer, and the same grant without the mark still writes.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-12-01).
 *
 *   `texMcpWriteRefusal` ignoring `meta`
 *     → "a test chat's write is refused at the door, alone or in a batch" fails (the note is overwritten)
 *   `texMcpDoor.js` without `texMcpTestChatActionRefusal`
 *     → "Tex's record-keeping actions are refused on a test chat's turn" fails
 *   `testChatTurn` answering true for any `_meta`
 *     → "the same grant without the mark still writes" fails
 *   `testChatMayAct` ignoring the op (any op of a listed action)
 *     → "only a literal true marks a test chat, and only the listed actions pass it" fails
 *   `TEST_CHAT_ACTIONS` without `tex_setup` (2026-12-22)
 *     → "a test chat's turn reads Tex's setup as a real turn does, alone or in a batch" fails
 *   the door's `ASKS_READS` holding "close" (2026-12-23)
 *     → "a test chat's turn lists asks and rules, and its close, leave and teach are refused" fails
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { TEX_MCP_ACTION_PATH, TEX_MCP_BATCH_PATH, TEX_MCP_CALL_PATH } from "../src/http/texMcpDoor.js";
import { testChatTurn, texMcpTestChatActionRefusal } from "../src/http/texMcpReadOnly.js";
import { BATCH_METHOD } from "../../../packages/shared/src/texContract/doorBatch.cjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-test-chat-door.test";
const TEXTS_TOKEN = `cat_tchat_texts_${"1".repeat(23)}`;
const TODO = "# To do\n\n- Pay rent\n";
const SETUP_PATH = "ai/production/texting-assistant.md";
const SETUP = "---\nmodel: haiku\n---\nThe setup's words.\n";
const MARK = { testChat: true, turn: "lab_turn_0001" };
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
/** One request straight to the entrypoint, as Tex's Worker sends it over `CONTEXT_MCP`. */
async function post(path, body) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request(`https://context-mcp.binding${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TEXTS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, ...body }),
    }),
    env,
    ctx,
  );
  const json = await response.json();
  await settle();
  assert.equal(response.status, 200, JSON.stringify(json));
  return json.result;
}

const call = (name, args, meta) => post(TEX_MCP_CALL_PATH, { method: "tools/call", params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } });
const action = (name, args, meta) => post(TEX_MCP_ACTION_PATH, { method: "tools/call", params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } });
const batch = (calls, meta) => post(TEX_MCP_BATCH_PATH, { method: BATCH_METHOD, params: { calls, ...(meta ? { _meta: meta } : {}) } });
const words = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

let restore = [];
let mine;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restore.push(s3.install());
  const controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_tchat_mine", "tchatter", storage("tchat-mine"));
  mine = s3.bucketFor("tchat-mine");
  mine.set("privacy.md", { body: manifest(), etag: "p0" });
  mine.set("todo.md", { body: TODO, etag: "t0" });
  controlPlane.addWorkspace("ws_tchat_pin", "context-lc", storage("tchat-pin"), { kind: "shared" });
  const pin = s3.bucketFor("tchat-pin");
  pin.set("privacy.md", { body: manifest(), etag: "p1" });
  pin.set(SETUP_PATH, { body: SETUP, etag: "s0" });
  const scopes = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_tchat_mine", role: "owner", userId: "user_tchat", accessToken: TEXTS_TOKEN, scopes, clientId: "context_texts", alsoMemberOf: [{ workspaceId: "ws_tchat_pin", role: "member" }] });
});
after(() => {
  for (const undo of restore.reverse()) undo();
  restore = [];
});

test("a test chat's turn still reads through the door", async () => {
  const read = await call("fetch", { id: "todo.md" }, MARK);
  assert.notEqual(read.isError, true, words(read));
  assert.ok(words(read).includes("Pay rent"), words(read));
});

test("a test chat's write is refused at the door, alone or in a batch", async () => {
  for (const [name, args, meta] of [
    ["write_note", { path: "todo.md", content: "overwritten" }, { ...MARK, legacy: true }],
    ["write", { path: "todo.md", content: "overwritten" }, MARK],
    ["write", { action: "remember", note: "todo.md", fact: "overwritten" }, MARK],
    ["manage", { action: "archive", args: { path: "todo.md" } }, MARK],
    ["no_such_tool", { path: "todo.md" }, MARK],
  ]) {
    const result = await call(name, args, meta);
    assert.equal(result.isError, true, `${name} answered: ${words(result)}`);
    assert.match(words(result), /test chat's turn only reads/, name);
  }
  const batched = await batch([{ kind: "call", name: "fetch", arguments: { id: "todo.md" } }, { kind: "call", name: "write", arguments: { path: "todo.md", content: "overwritten" } }], MARK);
  const [read, write] = batched.answers;
  assert.ok(words(read.result).includes("Pay rent"), "the batch's read answers");
  assert.equal(write.result?.isError, true, JSON.stringify(write));
  assert.match(words(write.result), /test chat's turn only reads/);
  assert.equal(mine.get("todo.md")?.body, TODO, "no note changed");
});

test("a test chat's turn lists asks and rules, and its close, leave and teach are refused", async () => {
  for (const op of ["list", "rules"]) {
    const result = await call("manage", { action: "asks", args: { op } }, MARK);
    assert.doesNotMatch(words(result), /test chat's turn only reads/, op);
  }
  for (const args of [{ op: "close", asks: ["a"], reason: "done" }, { op: "leave", asks: ["a"], seen: 1 }, { op: "teach", name: "x" }, {}, { op: "LIST" }]) {
    const result = await call("manage", { action: "asks", args }, MARK);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(words(result), /test chat's turn only reads/, JSON.stringify(args));
  }
});

test("Tex's record-keeping actions are refused on a test chat's turn, alone or in a batch", async () => {
  for (const name of ["tex_ledger", "tex_asks", "tex_setup", "tex_notes", "tex_desk", "tex_turn", "tex_control"]) {
    const result = await action(name, { op: "get", do: "get" }, MARK);
    assert.equal(result.isError, true, name);
    assert.match(words(result), /keeps Tex's own records in the test chat/, name);
  }
  const batched = await batch([{ kind: "action", name: "tex_ledger", arguments: { op: "get" } }], MARK);
  assert.match(words(batched.answers[0].result), /keeps Tex's own records in the test chat/);
});

test("a test chat's turn reads Tex's setup as a real turn does, alone or in a batch", async () => {
  // Refused until 2026-12-22, so every Lab test ran on the built-in words with none of Tex's skills.
  const args = { op: "read", path: SETUP_PATH };
  assert.equal((await action("tex_setup", args)).structuredContent?.text, SETUP, "a real turn's read");
  assert.equal((await action("tex_setup", args, MARK)).structuredContent?.text, SETUP);
  const batched = await batch([{ kind: "action", name: "tex_setup", arguments: args }], MARK);
  assert.equal(batched.answers[0].result?.structuredContent?.text, SETUP, JSON.stringify(batched));
  // The mark opens no other note: only one under `ai/`, as for a real turn.
  assert.equal((await action("tex_setup", { op: "read", path: "todo.md" }, MARK)).isError, true);
});

test("the same grant without the mark still writes: the mark narrows, it never widens", async () => {
  const result = await call("write_note", { path: "notes/kept.md", content: "# Kept\n" }, { legacy: true, testChat: "yes" });
  assert.notEqual(result.isError, true, words(result));
  assert.ok(mine.get("notes/kept.md")?.body?.includes("# Kept"), "the unmarked write landed");
});

test("only a literal true marks a test chat, and only the listed actions pass it", () => {
  assert.equal(testChatTurn({ testChat: true }), true);
  for (const meta of [null, undefined, {}, { testChat: "true" }, { testChat: 1 }, [true]]) assert.equal(testChatTurn(meta), false);
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_web" }, MARK), null);
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_session", arguments: {} }, MARK), null);
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_turn", arguments: { op: "open" } }, MARK), null);
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_notes", arguments: { do: "team_can_see", path: "a.md" } }, MARK), null);
  // A check-in run in a test chat lists the tree to tell what changed: refused, every one of them failed (2026-12-22).
  for (const op of ["tree_changed", "tree_entries", "tree_jobs"]) {
    assert.equal(texMcpTestChatActionRefusal({ name: "tex_notes", arguments: { do: op } }, MARK), null, op);
  }
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_notes", arguments: { do: "file_bytes", path: "a.pdf" } }, MARK)?.isError, true, "a file's bytes are not a read a test turn needs");
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_desk", arguments: { op: "read" } }, MARK), null);
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_setup", arguments: { op: "read", path: "ai/production/texting-assistant.md" } }, MARK), null);
  // The same actions' other ops write, and are refused.
  for (const [name, args] of [["tex_turn", { op: "close" }], ["tex_turn", {}], ["tex_notes", { do: "write" }], ["tex_desk", { op: "learn" }], ["tex_desk", { op: ["read"] }], ["tex_setup", {}], ["tex_setup", { op: "write" }]]) {
    assert.equal(texMcpTestChatActionRefusal({ name, arguments: args }, MARK)?.isError, true, `${name} ${JSON.stringify(args)}`);
  }
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_ledger" }, {}), null, "an unmarked action keeps its own checks");
  assert.equal(texMcpTestChatActionRefusal({ name: "tex_ledger" }, MARK)?.isError, true);
});
