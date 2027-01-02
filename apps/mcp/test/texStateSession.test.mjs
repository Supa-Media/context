/**
 * The session check of `tex_state` (`src/tools/texState.js` `sessionKey`), asked over the `TexMcp` door with a grant for
 * each role and client. Each case fails without the check it covers (run and reverted, 2026-12-24).
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { TEX_MCP_ACTION_PATH } from "../src/http/texMcpDoor.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const S3_ENDPOINT = "https://s3.example-tex-state.test";
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };
const GROUP = "a".repeat(64);
const HEX = "c".repeat(64);
const TURN = "turn_abcdef12";
const AGENT = ".context/agent/";
/** A record of each kind the action keeps, but a routine's runs. */
const RECORDS = [
  "nudges.json",
  "memory-nudge.json",
  "about-recheck.json",
  "voice-profile.json",
  "conversations/texts-picture.json",
  "conversations/texts-photos.json",
  "reviews/texts.json",
  `reviews/group-${HEX}.json`,
  `log/${HEX}/1795000000000-0001.json`,
  `downloads/1795000000000-l-${"b".repeat(32)}.json`,
  `steer/${TURN}/1700000000000-evt_1.json`,
  `running/${TURN}.json`,
  `cancel/${TURN}.json`,
  `go/${TURN}.json`,
].map((key) => `${AGENT}${key}`);
const RUNS = `${AGENT}tex/routines/daily/brief.json`;
const FOLDERS = ["downloads/", "log/", `log/${HEX}/`, "running/", "cancel/", "go/", "turns/"].map((folder) => ({ op: "list", prefix: `${AGENT}${folder}` }));
const LISTS = [...FOLDERS, { op: "list", prefix: `${AGENT}steer/${TURN}/`, limit: 40 }];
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

const token = (name) => `cat_texstate_${name}_${"0".repeat(24)}`;
const READ = ["context:read"];
const WRITE = ["context:read", "context:write"];
const ALL = ["context:read", "context:write", "context:private"];
/** Each login: the workspace it is on, the role held there and the client it is for. */
const LOGINS = {
  owner: { workspaceId: "ws_tst_own", role: "owner", scopes: ALL, clientId: "context_texts" },
  ownerRoutine: { workspaceId: "ws_tst_own", role: "owner", scopes: ALL, clientId: "context_routines" },
  ownerCheckIn: { workspaceId: "ws_tst_own", role: "owner", scopes: ALL, clientId: "context_heartbeat" },
  ownerApp: { workspaceId: "ws_tst_own", role: "owner", scopes: ALL, clientId: "context_console" },
  member: { workspaceId: "ws_tst_own", role: "member", scopes: READ, clientId: "some_mcp_client" },
  memberWrites: { workspaceId: "ws_tst_own", role: "member", scopes: WRITE, clientId: "some_mcp_client" },
  editor: { workspaceId: "ws_tst_own", role: "editor", scopes: WRITE, clientId: "some_mcp_client" },
  editorRoutine: { workspaceId: "ws_tst_own", role: "editor", scopes: WRITE, clientId: "context_routines" },
  editorRoutine2: { workspaceId: "ws_tst_own", role: "editor", scopes: WRITE, clientId: "context_routines" },
  sharedOwner: { workspaceId: "ws_tst_shared", role: "owner", scopes: ALL, clientId: "some_mcp_client" },
  group: { workspaceId: "ws_tst_shared", role: "editor", scopes: WRITE, clientId: "context_texts_group", texChatId: GROUP },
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
  controlPlane.addWorkspace("ws_tst_own", "tstown", storage("tst-own"));
  controlPlane.addWorkspace("ws_tst_shared", "tstshared", storage("tst-shared"), { kind: "shared" });
  for (const [name, login] of Object.entries(LOGINS)) await controlPlane.addGrant({ ...login, userId: OWNERS.includes(name) ? "user_tst_owner" : `user_tst_${name}`, accessToken: token(name) });
  for (const key of [...RECORDS, RUNS]) assert.equal((await act("owner", "tex_state", { op: "put", key, value: KEPT, ...(key.endsWith("/nudges.json") ? { ifVersion: null } : {}) })).isError, undefined, key);
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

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

const state = (who, args) => act(who, "tex_state", args);

test("tex_state: the session check, for every client, op and record", async () => {
  for (const who of OWNERS) {
    for (const key of [...RECORDS, RUNS]) assert.deepEqual((await state(who, { op: "get", key })).structuredContent, { found: true, text: KEPT }, `${who} ${key}`);
    for (const args of LISTS) assert.equal((await state(who, args)).isError, undefined, `${who} ${args.prefix}`);
  }
  for (const who of OTHERS) {
    const calls = [
      ...RECORDS.flatMap((key) => [{ op: "get", key }, { op: "put", key, value: SENT }, { op: "delete", key }]),
      { op: "get", key: `${AGENT}history/texts.json` },
      { op: "delete", key: `${AGENT}turns/${TURN}.json` },
      { op: "delete", key: RUNS },
      ...LISTS,
    ];
    for (const args of calls) {
      const answer = await state(who, args);
      assert.equal(answer.isError, true, `${who} ${args.op} ${args.key ?? args.prefix}`);
      assert.equal(answer.structuredContent, undefined, `${who} ${args.op} ${args.key ?? args.prefix}`);
    }
  }
  for (const key of RECORDS) assert.equal((await state("owner", { op: "get", key })).structuredContent.text, KEPT, key);
});

test("tex_state: a routine's own login keeps its own runs' record", async () => {
  for (const who of OTHERS.filter((name) => name !== "editorRoutine")) {
    for (const args of [{ op: "get", key: RUNS }, { op: "put", key: RUNS, value: SENT }]) assert.equal((await state(who, args)).isError, true, `${who} ${args.op}`);
  }
  const none = { found: false, text: null };
  const read = async (who) => (await state(who, { op: "get", key: RUNS })).structuredContent;
  assert.deepEqual(await read("ownerRoutine"), { found: true, text: KEPT });
  assert.deepEqual(await read("editorRoutine"), none);
  assert.equal((await state("editorRoutine", { op: "put", key: RUNS, value: SENT })).isError, undefined);
  assert.deepEqual(await read("editorRoutine"), { found: true, text: SENT });
  assert.deepEqual(await read("editorRoutine2"), none);
  for (const who of OWNERS) assert.deepEqual(await read(who), { found: true, text: KEPT }, who);
  // The account is the session's: a call names neither another's folder nor an account.
  for (const args of [{ op: "get", key: `${AGENT}runs-by/user_tst_editorRoutine/tex/routines/daily/brief.json` }, { op: "get", key: RUNS, actorUserId: "user_tst_owner" }]) {
    for (const who of ["owner", "editorRoutine", "editorRoutine2"]) assert.equal((await state(who, args)).isError, true, `${who} ${args.key}`);
  }
});

test("tex_state: a shared workspace and a group chat, as before", async () => {
  for (const who of ["sharedOwner", "group"]) {
    const key = `${AGENT}steer/${TURN}/1700000000000-${who}.json`;
    assert.equal((await state(who, { op: "put", key, value: SENT })).isError, undefined, who);
    assert.deepEqual((await state(who, { op: "get", key })).structuredContent, { found: true, text: SENT }, who);
    assert.ok((await state(who, LISTS.at(-1))).structuredContent.keys.includes(key), who);
  }
});
