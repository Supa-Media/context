/**
 * `manage` action `members` (`tools/members.js`): a shared workspace's owner manages its members from an agent (Agent
 * parity, 2026-12-06). Through the worker, against the stub control plane, which clears as the real route does
 * (`apps/convex/__tests__/controlPlane/workspaceMembers.test.ts` proves the real route and the app's handlers); and the
 * tool directly, for the refusals it makes before the control plane is asked.
 *
 * Billy's privacy review (2026-12-06): a remove is read back to the owner and runs only with the confirm code it
 * answered, and email addresses come back only with emails: true.
 *
 * Sabotage (temporary local edits, reverted; failures measured):
 *   `toolManageMembers` skipping its untrusted-turn check                         1
 *   `toolManageMembers` skipping its group-chat check                             1
 *   remove running without checking the confirm code                              1
 *   list showing emails without emails: true                                      2
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { toolManageMembers } from "../src/tools/members.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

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
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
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
  assert.match(answer.text, /"Homer" @homer: the owner \(this is the person\)/);
  assert.match(answer.text, /@bart: an editor/);
  assert.match(answer.text, /ada@example\.test as a member/);
  assert.doesNotMatch(answer.text, /homer@example\.test|bart@example\.test/, "no member's email unless asked");
  assert.equal(memberCalls().at(-1).workspaceId, "ws_team");
  const asked = await members(OWNER, { op: "list", emails: true }, { context: "@homer-team" });
  assert.match(asked.text, /@bart, bart@example\.test: an editor/);
});

test("a role change, a removal and a cancelled invitation run at once, with no hold, and say what is true now", async () => {
  const before = memberCalls().length;
  const role = await members(OWNER, { op: "set_role", who: "@bart", role: "member" }, { context: "@homer-team" });
  assert.equal(role.isError, false, role.text);
  assert.equal(role.text, "@bart is now a member here.");
  const readBack = await members(OWNER, { op: "remove", who: "@bart" }, { context: "@homer-team" });
  assert.equal(readBack.isError, false, readBack.text);
  assert.match(readBack.text, /^Not removed yet\. Say back to the owner, in one line: remove @bart from @homer-team\?/);
  const code = readBack.text.match(/confirm: "([0-9a-f]{10})"/)[1];
  const removed = await members(OWNER, { op: "remove", who: "@bart", confirm: code }, { context: "@homer-team" });
  assert.match(removed.text, /^@bart is no longer in this workspace/);
  const cancelled = await members(OWNER, { op: "cancel_invite", who: "ada@example.test" }, { context: "@homer-team" });
  assert.match(cancelled.text, /invitation to ada@example\.test is taken back/);
  assert.deepEqual(
    memberCalls().slice(before).map(({ op, who, role: given }) => [op, who, given]),
    [
      ["set_role", "@bart", "member"],
      ["list", undefined, undefined],
      ["list", undefined, undefined],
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
    assert.equal((await toolManageMembers(store, { op: "set_role", who: "@bart", role: "member" }, session)).isError, undefined);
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

test("a remove runs only with the confirm code its read-back gave, for that member, and names them by name and @handle", async () => {
  const asked = [];
  const people = [
    { handle: "homer", name: "Homer", role: "owner", owner: true, you: true },
    { handle: "bart", name: "Bart Simpson", email: "bart@example.test", role: "editor", owner: false, you: false },
    { handle: "lisa", email: "lisa@example.test", role: "member", owner: false, you: false },
  ];
  const store = {
    workspaceSetup: {
      members: async (request) => (asked.push(request), request.op === "list" ? { ok: true, people, invitations: [] } : { ok: true, done: "removed", who: request.who }),
    },
  };
  const session = { workspaceId: "ws_team", workspaceSlug: "homer-team", actorUserId: "user_homer", actorClientId: "context_texts", role: "owner" };
  const removes = () => asked.filter((request) => request.op === "remove");

  const readBack = await toolManageMembers(store, { op: "remove", who: "BART@example.test" }, session);
  assert.match(readBack.content[0].text, /remove "Bart Simpson" \(@bart\) from @homer-team\?/);
  assert.doesNotMatch(readBack.content[0].text, /bart@example\.test/i);
  const code = readBack.structuredContent.confirm;
  assert.equal(removes().length, 0, "the read-back removes nobody");

  for (const confirm of ["0000000000", (await toolManageMembers(store, { op: "remove", who: "@lisa" }, session)).structuredContent.confirm]) {
    const refused = await toolManageMembers(store, { op: "remove", who: "@bart", confirm }, session);
    assert.equal(refused.isError, true, "a made-up code, or another member's, removes nobody");
  }
  const elsewhere = await toolManageMembers(store, { op: "remove", who: "@bart", confirm: code }, { ...session, workspaceId: "ws_other" });
  assert.equal(elsewhere.isError, true, "a code is for one workspace");
  assert.equal(removes().length, 0);

  const done = await toolManageMembers(store, { op: "remove", who: "@bart", confirm: code }, session);
  assert.equal(done.isError, undefined, done.content?.[0]?.text);
  assert.deepEqual(removes(), [{ op: "remove", who: "@bart" }], "the member the owner confirmed, by @handle");

  const nobody = await toolManageMembers(store, { op: "remove", who: "@maggie", confirm: code }, session);
  assert.match(nobody.content[0].text, /not in this workspace/);
  assert.equal(removes().length, 1, "someone the list doesn't show is never sent to the control plane");
});

test("emails stay out of the list and its structured answer unless asked for", async () => {
  const people = [{ handle: "bart", email: "bart@example.test", role: "editor", owner: false, you: false }];
  const store = { workspaceSetup: { members: async () => ({ ok: true, people, invitations: [] }) } };
  const session = { workspaceId: "ws_team", actorClientId: "context_texts", role: "owner" };
  const plain = await toolManageMembers(store, { op: "list" }, session);
  assert.doesNotMatch(JSON.stringify(plain), /bart@example\.test/);
  assert.match(plain.content[0].text, /Email addresses are left out/);
  const asked = await toolManageMembers(store, { op: "list", emails: true }, session);
  assert.match(asked.content[0].text, /bart@example\.test/);
  assert.equal(asked.structuredContent.people[0].email, "bart@example.test");
});
