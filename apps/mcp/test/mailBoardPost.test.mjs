// Posting on the workspace board through the worker (`src/tools/notes/mailBoard.js`; agent mail v2, change 10): the
// first post makes `board.md`, team, holding only its first words; a board that is not team takes no posts; an
// ask, a named recipient and personal data are refused before anything is written. Fake values only.
//
// Sabotage: drop `boardSendRefusal` from `mail.js` → "an ask on the board is refused" fails; drop the visibility from
// `makeBoardNote` → "the first post makes the board, team" fails.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-board.test";
const TOKEN_TEAM = `cat_board_team__${"0".repeat(24)}`;
const TOKEN_SHUT = `cat_board_shut__${"0".repeat(24)}`;
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function manifest(defaultVisibility, overrides = "  # none") {
  return (
    "---\nrole: privacy-manifest\n---\n\n" +
    `<!-- BEGIN BRAIN PRIVACY RULES -->\n\n\`\`\`yaml\ndefault_visibility: ${defaultVisibility}\n\n` +
    `folder_defaults:\n  # none\n\nnote_overrides:\n${overrides}\n` +
    "```\n\n<!-- END BRAIN PRIVACY RULES -->\n"
  );
}

function binding(bucket, key) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: `AKIAEXAMPLEEXAMPLE${key}`,
    secretAccessKey: `wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLE${key}`,
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

let team;
let shut;
let restoreS3;
let restoreControlPlane;
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.addWorkspace("ws_board_team", "boardteam", binding("board-team", "BA"), { kind: "shared" });
  controlPlane.addWorkspace("ws_board_shut", "boardshut", binding("board-shut", "BB"), { kind: "shared" });
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  team = s3.bucketFor("board-team");
  team.set("privacy.md", { body: manifest("team"), etag: "p0" });
  shut = s3.bucketFor("board-shut");
  // A board its owner set private after it was made.
  shut.set("privacy.md", { body: manifest("private", "  board.md: private"), etag: "p0" });
  shut.set("board.md", { body: "# Board\n", etag: "b0" });
  const write = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_board_team", role: "owner", userId: "user_nora", accessToken: TOKEN_TEAM, scopes: write, clientId: "c_team", clientName: "Claude" });
  await controlPlane.addGrant({ workspaceId: "ws_board_shut", role: "owner", userId: "user_nora", accessToken: TOKEN_SHUT, scopes: write, clientId: "c_shut", clientName: "Claude" });
});

async function call(token, name, args = {}) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
    ctx
  );
  const body = JSON.parse(await response.text());
  await settle();
  const result = body?.result;
  return { text: result?.content?.[0]?.text || body?.error?.message || "", isError: Boolean(result?.isError) };
}

test("the first post makes the board, team, and lands on it", async () => {
  const sent = await call(TOKEN_TEAM, "write_note", { path: "board.md", mail: { text: "Deploy is green for today", topic: "deploys" } });
  assert.ok(!sent.isError, sent.text);
  assert.match(sent.text, /mail: sent to everyone/);
  assert.match(sent.text, /^visibility: team$/m, "the first post's answer says the board is team");
  const body = team.get("board.md").body;
  assert.match(body, /^# Board\n/);
  assert.match(body, /Posts are kept 30 days/);
  assert.match(body, /to everyone: \[topic: deploys\] Deploy is green for today|to everyone: Deploy is green for today/);
});

test("an ask on the board is refused, and so is a named recipient", async () => {
  const asked = await call(TOKEN_TEAM, "write_note", { path: "board.md", mail: { text: "who owns the 1 PM run?", kind: "ask", topic: "runs" } });
  assert.ok(asked.isError);
  assert.match(asked.text, /never asks/);
  const named = await call(TOKEN_TEAM, "write_note", { path: "board.md", mail: { text: "fyi", to: "ops-bot", topic: "runs" } });
  assert.ok(named.isError);
  assert.match(named.text, /goes to everyone/);
  assert.doesNotMatch(team.get("board.md").body, /who owns|fyi/);
});

test("personal data is refused before anything is written", async () => {
  const sent = await call(TOKEN_TEAM, "write_note", { path: "board.md", mail: { text: "reach Nora at nora@example.test", topic: "contact" } });
  assert.ok(sent.isError);
  assert.match(sent.text, /an email address/);
  assert.doesNotMatch(team.get("board.md").body, /example\.test/);
});

test("a board set private takes no posts until it is team again", async () => {
  const sent = await call(TOKEN_SHUT, "write_note", { path: "board.md", mail: { text: "hello", topic: "hi" } });
  assert.ok(sent.isError);
  assert.match(sent.text, /private now.*Set it to team/);
  assert.equal(shut.get("board.md").body, "# Board\n");
});

test("any other missing note is still not found", async () => {
  const sent = await call(TOKEN_TEAM, "write_note", { path: "boards.md", mail: { text: "hello", topic: "hi" } });
  assert.ok(sent.isError);
  assert.match(sent.text, /not found/i);
});
