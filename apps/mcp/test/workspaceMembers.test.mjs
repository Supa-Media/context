/**
 * `manage` action `members` (`tools/members.js`): a shared workspace's owner manages its members from an agent (Agent
 * parity, 2026-12-06). Through the worker, against the stub control plane, which clears as the real route does
 * (`apps/convex/__tests__/controlPlane/workspaceMembers.test.ts` proves the real route and the app's handlers); and the
 * tool directly, for the refusals it makes before the control plane is asked.
 *
 * Sabotage (temporary local edits, reverted; failures measured):
 *   `toolManageMembers` skipping its untrusted-turn check                         1
 *   `toolManageMembers` skipping its group-chat check                             1
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { toolManageMembers } from "../src/tools/members.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-workspace-members.test";
const OWNER = `cat_wsmembers_owner_${"0".repeat(21)}`;
const READONLY = `cat_wsmembers_ro_${"0".repeat(24)}`;
const MEMBER = `cat_wsmembers_member_${"0".repeat(20)}`;
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function binding(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEWM",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEWM",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

async function call(token, name, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
    ctx,
  );
  const body = JSON.parse(await response.text());
  await settle();
  return { text: body?.result?.content?.[0]?.text || body?.error?.message || "", isError: body?.result?.isError === true || !!body?.error };
}

const members = (token, args, extra = {}) => call(token, "manage", { action: "members", args, ...extra });

let controlPlane;
let restoreS3;
let restoreControlPlane;
let previousFetch;
before(async () => {
  restoreS3 = createS3Backend(S3_ENDPOINT).install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  previousFetch = globalThis.fetch;
  controlPlane.addWorkspace("ws_home", "homer", binding("wm-home"));
  controlPlane.addWorkspace("ws_team", "homer-team", binding("wm-team"), { kind: "shared" });
  controlPlane.addWorkspace("ws_other", "marge", binding("wm-other"));
  await controlPlane.addGrant({
    workspaceId: "ws_home",
    userId: "user_homer",
    accessToken: OWNER,
    scopes: ["context:read", "context:write", "context:private"],
    alsoMemberOf: [{ workspaceId: "ws_team", role: "owner" }],
  });
  await controlPlane.addGrant({ workspaceId: "ws_home", userId: "user_homer", accessToken: READONLY, scopes: ["context:read"] });
  await controlPlane.addGrant({
    workspaceId: "ws_other",
    userId: "user_marge",
    accessToken: MEMBER,
    alsoMemberOf: [{ workspaceId: "ws_team", role: "member" }],
  });
});
after(() => {
  if (previousFetch) globalThis.fetch = previousFetch;
  restoreControlPlane?.();
  restoreS3?.();
});

const memberCalls = () => controlPlane.workspaceSetupCalls.filter((entry) => entry.path === "/gateway/workspaces/members");

test("the owner lists who is in a shared workspace and who is invited", async () => {
  const answer = await members(OWNER, { op: "list" }, { context: "@homer-team" });
  assert.equal(answer.isError, false, answer.text);
  assert.match(answer.text, /2 people are in this workspace/);
  assert.match(answer.text, /"Homer" @homer, homer@example\.test: the owner \(this is the person\)/);
  assert.match(answer.text, /@bart, bart@example\.test: an editor/);
  assert.match(answer.text, /ada@example\.test as a member/);
  assert.equal(memberCalls().at(-1).workspaceId, "ws_team");
});

test("a role change, a removal and a cancelled invitation run at once, with no hold, and say what is true now", async () => {
  const before = memberCalls().length;
  const role = await members(OWNER, { op: "set_role", who: "@bart", role: "member" }, { context: "@homer-team" });
  assert.equal(role.isError, false, role.text);
  assert.equal(role.text, "@bart is now a member here.");
  const removed = await members(OWNER, { op: "remove", who: "@bart" }, { context: "@homer-team" });
  assert.match(removed.text, /^@bart is no longer in this workspace/);
  const cancelled = await members(OWNER, { op: "cancel_invite", who: "ada@example.test" }, { context: "@homer-team" });
  assert.match(cancelled.text, /invitation to ada@example\.test is taken back/);
  assert.deepEqual(
    memberCalls().slice(before).map(({ op, who, role: given }) => [op, who, given]),
    [
      ["set_role", "@bart", "member"],
      ["remove", "@bart", undefined],
      ["cancel_invite", "ada@example.test", undefined],
    ],
  );
});

test("the control plane's refusals reach the person in its words", async () => {
  const owner = await members(OWNER, { op: "remove", who: "@homer" }, { context: "@homer-team" });
  assert.equal(owner.isError, true);
  assert.match(owner.text, /Context app/);
  const personal = await members(OWNER, { op: "list" });
  assert.equal(personal.isError, true);
  assert.match(personal.text, /personal workspace/);
  const member = await members(MEMBER, { op: "remove", who: "@homer" }, { context: "@homer-team" });
  assert.equal(member.isError, true);
});

test("a read-only connection changes nobody", async () => {
  const before = memberCalls().length;
  const answer = await members(READONLY, { op: "remove", who: "@bart" }, { context: "@homer-team" });
  assert.equal(answer.isError, true);
  assert.equal(memberCalls().length, before);
});

test("arguments the tool can't use are refused in words, before the control plane is asked", async () => {
  const before = memberCalls().length;
  for (const args of [{}, { op: "purge" }, { op: "remove" }, { op: "set_role", who: "@bart" }, { op: "set_role", who: "@bart", role: "owner" }]) {
    const answer = await members(OWNER, args, { context: "@homer-team" });
    assert.equal(answer.isError, true, JSON.stringify(args));
  }
  assert.equal(memberCalls().length, before);
});

test("an untrusted turn can list but not change; a group chat can do neither", async () => {
  const asked = [];
  const store = { workspaceSetup: { members: async (request) => (asked.push(request), request.op === "list" ? { ok: true, people: [], invitations: [] } : { ok: true, done: "removed", who: request.who }) } };
  const owner = { workspaceId: "ws_team", actorClientId: "context_texts", role: "owner" };
  const untrusted = { ...owner, egress: { ledger: { untrusted: true } } };

  const refused = await toolManageMembers(store, { op: "remove", who: "@bart" }, untrusted);
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /read something untrusted/);
  assert.equal(asked.length, 0, "the control plane was not asked");
  assert.equal((await toolManageMembers(store, { op: "list" }, untrusted)).isError, undefined);
  assert.equal(asked.length, 1);

  for (const session of [owner, { ...owner, egress: { ledger: { untrusted: false } } }, null]) {
    assert.equal((await toolManageMembers(store, { op: "remove", who: "@bart" }, session)).isError, undefined);
  }

  const group = { ...owner, actorClientId: "context_texts_group" };
  const before = asked.length;
  for (const args of [{ op: "list" }, { op: "remove", who: "@bart" }]) {
    const answer = await toolManageMembers(store, args, group);
    assert.equal(answer.isError, true);
    assert.match(answer.content[0].text, /not a group chat/);
  }
  assert.equal(asked.length, before);
});
