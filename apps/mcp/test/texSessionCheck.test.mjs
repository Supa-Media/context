/**
 * The session check of `tex_ledger` and `tex_desk` `read` (`src/tools/ownWorkspaceSession.js`), asked over the `TexMcp`
 * door with a grant for each role and client. Each case fails without the check it covers (run and reverted, 2026-12-24).
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { TEX_MCP_ACTION_PATH } from "../src/http/texMcpDoor.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const S3_ENDPOINT = "https://s3.example-tex-session.test";
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };
const GROUP = "a".repeat(64);
const KEPT = "KEPT-WORDS";
const SENT = "SENT-WORDS";

const storage = (bucket) => ({
  provider: "s3",
  endpoint: S3_ENDPOINT,
  region: "auto",
  bucket,
  accessKeyId: "AKIAEXAMPLEEXAMPLETS",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETS",
  forcePathStyle: true,
  capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
  status: "active",
});

const token = (name) => `cat_texsession_${name}_${"0".repeat(24)}`;
const READ = ["context:read"];
const WRITE = ["context:read", "context:write"];
const ALL = ["context:read", "context:write", "context:private"];
/** Each login: the workspace it is on, the role held there and the client it is for. */
const LOGINS = {
  owner: { workspaceId: "ws_ts_own", role: "owner", scopes: ALL, clientId: "context_texts" },
  ownerRoutine: { workspaceId: "ws_ts_own", role: "owner", scopes: ALL, clientId: "context_routines" },
  ownerCheckIn: { workspaceId: "ws_ts_own", role: "owner", scopes: ALL, clientId: "context_heartbeat" },
  ownerApp: { workspaceId: "ws_ts_own", role: "owner", scopes: ALL, clientId: "context_console" },
  member: { workspaceId: "ws_ts_own", role: "member", scopes: READ, clientId: "some_mcp_client" },
  memberWrites: { workspaceId: "ws_ts_own", role: "member", scopes: WRITE, clientId: "some_mcp_client" },
  editor: { workspaceId: "ws_ts_own", role: "editor", scopes: WRITE, clientId: "some_mcp_client" },
  editorRoutine: { workspaceId: "ws_ts_own", role: "editor", scopes: WRITE, clientId: "context_routines" },
  sharedOwner: { workspaceId: "ws_ts_shared", role: "owner", scopes: ALL, clientId: "some_mcp_client" },
  group: { workspaceId: "ws_ts_shared", role: "editor", scopes: WRITE, clientId: "context_texts_group", texChatId: GROUP },
};
const OWNERS = ["owner", "ownerRoutine", "ownerCheckIn", "ownerApp"];
const OTHERS = ["member", "memberWrites", "editor", "editorRoutine"];

let restoreS3;
let restoreControlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_ts_own", "tsown", storage("ts-own"));
  controlPlane.addWorkspace("ws_ts_shared", "tsshared", storage("ts-shared"), { kind: "shared" });
  for (const [name, login] of Object.entries(LOGINS)) await controlPlane.addGrant({ ...login, userId: OWNERS.includes(name) ? "user_ts_owner" : `user_ts_${name}`, accessToken: token(name) });
  const kept = await act("owner", "tex_ledger", { op: "append", chat: "texts", entries: [line("t1", KEPT)] });
  assert.equal(kept.isError, undefined, JSON.stringify(kept));
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

const line = (id, text) => ({ v: 1, id, at: 1_000, kind: "text", event: "text", from: { kind: "person" }, text });

/** One of Tex's own actions over the binding, as `who`. */
async function act(who, name, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request(`https://context-mcp.binding${TEX_MCP_ACTION_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token(who)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  await settle();
  assert.equal(response.status, 200, `${who} ${name}: ${JSON.stringify(body)}`);
  return body.result;
}

/** Every op, as `tex_ledger` takes it, on the 1:1 chat. */
const OPS = [
  { op: "open" },
  { op: "read", chat: "texts" },
  { op: "read_many", reads: [{ chat: "texts" }] },
  { op: "oldest", chat: "texts" },
  { op: "append", chat: "texts", entries: [line("t2", SENT)] },
  { op: "prepend", chat: "texts", entries: [line("t0", SENT)] },
  { op: "keep_rounds", chat: "texts", key: "k", data: {} },
  { op: "rounds_of", chat: "texts", key: "k" },
  { op: "forget_rounds", chat: "texts", key: "k" },
  { op: "keep_frozen", chat: "texts", step: "fd", data: {} },
  { op: "frozen_of", chat: "texts", step: "fd" },
  { op: "keep_warm", chat: "texts", data: {} },
  { op: "warm_of", chat: "texts" },
  { op: "warm_used", chat: "texts" },
];

test("tex_ledger: the session check, for every client and op", async () => {
  for (const who of OWNERS) {
    assert.ok((await act(who, "tex_ledger", { op: "open" })).structuredContent.methods.includes("read"), who);
    assert.ok(JSON.stringify(await act(who, "tex_ledger", { op: "read", chat: "texts" })).includes(KEPT), who);
    assert.ok(JSON.stringify(await act(who, "tex_ledger", { op: "read_many", reads: [{ chat: "texts" }] })).includes(KEPT), who);
  }
  for (const who of OTHERS) {
    for (const args of OPS) {
      for (const asked of [args, { ...args, group: null }, { ...args, role: "owner", workspaceKind: "personal", session: { role: "owner" } }]) {
        const answer = await act(who, "tex_ledger", asked);
        assert.equal(answer.isError, true, `${who} ${args.op}`);
        assert.equal(answer.structuredContent, undefined, `${who} ${args.op}`);
        assert.ok(!JSON.stringify(answer).includes(KEPT), `${who} ${args.op}`);
      }
    }
  }
  const after = JSON.stringify(await act("owner", "tex_ledger", { op: "read", chat: "texts" }));
  assert.ok(after.includes(KEPT) && !after.includes(SENT));
});

test("tex_desk read: the session check", async () => {
  for (const who of OWNERS) assert.ok(JSON.stringify((await act(who, "tex_desk", { op: "read" })).structuredContent).includes(KEPT), who);
  for (const who of [...OTHERS, "sharedOwner"]) {
    const answer = await act(who, "tex_desk", { op: "read" });
    assert.equal(answer.isError, true, who);
    assert.equal(answer.structuredContent, undefined, who);
  }
});

test("tex_ledger: a shared workspace and a group chat", async () => {
  for (const who of ["sharedOwner", "group"]) assert.equal((await act(who, "tex_ledger", { op: "open" })).isError, true, who);
  assert.equal((await act("group", "tex_ledger", { op: "append", group: GROUP, chat: "chat", entries: [line("g1", "GROUP-WORDS")] })).isError, undefined);
  assert.ok((await act("group", "tex_ledger", { op: "open", group: GROUP })).structuredContent.methods.includes("read"));
  assert.ok(JSON.stringify(await act("group", "tex_ledger", { op: "read", group: GROUP, chat: "chat" })).includes("GROUP-WORDS"));
  assert.equal((await act("sharedOwner", "tex_ledger", { op: "open", group: GROUP })).structuredContent.methods, null, "a login that is not the chat's keeps none, as before");
});
