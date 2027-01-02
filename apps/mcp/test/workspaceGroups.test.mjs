/**
 * `manage` action `members`, the people-group ops (`tools/groups.js`): a shared workspace's owner manages its groups
 * from an agent (Agent parity, 2026-12-06). Through the worker against the stub control plane
 * (`apps/convex/__tests__/controlPlane/workspaceGroups.test.ts` proves the real route and the app's handlers), and the
 * tool directly, for what it refuses before the control plane is asked.
 *
 * Sabotage (temporary local edits, reverted; failures measured):
 *   delete_group running without checking the confirm code                        2
 *   the untrusted-turn check letting group changes through                        1
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { toolManageMembers } from "../src/tools/members.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-workspace-groups.test";
const OWNER = `cat_wsgroups_owner_${"0".repeat(22)}`;
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function binding(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEWG",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEWG",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

async function call(token, args, extra = {}) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "manage", arguments: { action: "members", args, ...extra } } }),
    }),
    env,
    ctx,
  );
  const body = JSON.parse(await response.text());
  await settle();
  return { text: body?.result?.content?.[0]?.text || body?.error?.message || "", isError: body?.result?.isError === true || !!body?.error };
}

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
  controlPlane.addWorkspace("ws_home", "homer", binding("wg-home"));
  controlPlane.addWorkspace("ws_team", "homer-team", binding("wg-team"), { kind: "shared" });
  await controlPlane.addGrant({
    workspaceId: "ws_home",
    userId: "user_homer",
    accessToken: OWNER,
    scopes: ["context:read", "context:write", "context:private"],
    alsoMemberOf: [{ workspaceId: "ws_team", role: "owner" }],
  });
});
after(() => {
  if (previousFetch) globalThis.fetch = previousFetch;
  restoreControlPlane?.();
  restoreS3?.();
});

const groupCalls = () => controlPlane.workspaceSetupCalls.filter((entry) => entry.path === "/gateway/workspaces/members");
const team = { context: "@homer-team" };

test("the owner lists groups, makes one, adds and takes out a member, through the worker", async () => {
  const before = groupCalls().length;
  const listed = await call(OWNER, { op: "groups" }, team);
  assert.equal(listed.isError, false, listed.text);
  assert.match(listed.text, /@homer-team-leads \(3 folders or notes shared with it\): @bart/);
  assert.match((await call(OWNER, { op: "make_group", group: "crew" }, team)).text, /^@homer-team-crew is made/);
  // Billy's condition (2026-12-06): an add names the person, the group and how much they can now open.
  assert.match(
    (await call(OWNER, { op: "group_add", group: "leads", who: "@bart" }, team)).text,
    /^@bart is in @leads now, and can open the 3 folders or notes shared with it\. Tell the owner so, in those words; group_remove undoes it\.$/,
  );
  assert.match((await call(OWNER, { op: "group_remove", group: "leads", who: "@bart" }, team)).text, /^@bart is out of @leads/);
  assert.deepEqual(
    groupCalls().slice(before).map(({ op, group, who }) => [op, group, who]),
    [
      ["groups", undefined, undefined],
      ["make_group", "crew", undefined],
      ["group_add", "leads", "@bart"],
      ["group_remove", "leads", "@bart"],
    ],
  );
});

test("a delete is read back first, and runs only with its code, on the group the list showed", async () => {
  const before = groupCalls().length;
  const readBack = await call(OWNER, { op: "delete_group", group: "@homer-team-leads" }, team);
  assert.equal(readBack.isError, false, readBack.text);
  assert.match(readBack.text, /^Not deleted yet\. Say back to the owner, in one line: delete @homer-team-leads from @homer-team\? It names 1 person, and the 3 folders or notes shared with it go back to their owners/);
  const code = readBack.text.match(/confirm: "([0-9a-f]{10})"/)[1];
  assert.equal(groupCalls().slice(before).filter((c) => c.op === "delete_group").length, 0, "the read-back deletes nothing");
  assert.equal((await call(OWNER, { op: "delete_group", group: "leads", confirm: "0000000000" }, team)).isError, true);
  const done = await call(OWNER, { op: "delete_group", group: "leads", confirm: code }, team);
  assert.match(done.text, /^@homer-team-leads is deleted/);
  assert.deepEqual(groupCalls().slice(before).filter((c) => c.op === "delete_group").map((c) => c.group), ["homer-team-leads"]);
  const ghost = await call(OWNER, { op: "delete_group", group: "ghosts", confirm: code }, team);
  assert.match(ghost.text, /no group called ghosts/);
});

test("a personal workspace is refused in the control plane's words", async () => {
  const personal = await call(OWNER, { op: "groups" });
  assert.equal(personal.isError, true);
});

test("bad arguments are refused in words before the control plane is asked", async () => {
  const before = groupCalls().length;
  for (const args of [{ op: "make_group" }, { op: "group_add", group: "leads" }, { op: "group_remove", who: "@bart" }, { op: "delete_group", group: "leads", confirm: "nope" }]) {
    assert.equal((await call(OWNER, args, team)).isError, true, JSON.stringify(args));
  }
  assert.equal(groupCalls().length, before);
});

test("an untrusted turn can list groups but not change them; a group chat can do neither", async () => {
  const asked = [];
  const store = { workspaceSetup: { members: async (request) => (asked.push(request), request.op === "groups" ? { ok: true, groups: [] } : { ok: true, done: "made", group: "@t-x" }) } };
  const owner = { workspaceId: "ws_team", actorClientId: "context_texts", role: "owner" };
  const untrusted = { ...owner, egress: { ledger: { untrusted: true } } };
  for (const args of [{ op: "make_group", group: "x" }, { op: "group_add", group: "x", who: "@bart" }, { op: "group_remove", group: "x", who: "@bart" }, { op: "delete_group", group: "x" }]) {
    const refused = await toolManageMembers(store, args, untrusted);
    assert.match(refused.content[0].text, /read something untrusted/, JSON.stringify(args));
  }
  assert.equal(asked.length, 0);
  assert.equal((await toolManageMembers(store, { op: "groups" }, untrusted)).isError, undefined);
  const group = { ...owner, actorClientId: "context_texts_group" };
  for (const args of [{ op: "groups" }, { op: "make_group", group: "x" }]) assert.match((await toolManageMembers(store, args, group)).content[0].text, /not a group chat/);
  assert.equal(asked.length, 1);
});

test("a delete code is for one group, one workspace and one person", async () => {
  const groups = [
    { name: "t-leads", label: "leads", members: [] },
    { name: "t-crew", label: "crew", members: [{ handle: "bart", live: true }] },
  ];
  const asked = [];
  const store = { workspaceSetup: { members: async (request) => (asked.push(request), request.op === "groups" ? { ok: true, groups } : { ok: true, done: "deleted", group: `@${request.group}` }) } };
  const session = { workspaceId: "ws_team", workspaceSlug: "t", actorUserId: "user_homer", actorClientId: "context_texts", role: "owner" };
  const code = (await toolManageMembers(store, { op: "delete_group", group: "leads" }, session)).structuredContent.confirm;
  for (const [args, who] of [
    [{ op: "delete_group", group: "crew", confirm: code }, session],
    [{ op: "delete_group", group: "leads", confirm: code }, { ...session, workspaceId: "ws_other" }],
    [{ op: "delete_group", group: "leads", confirm: code }, { ...session, actorUserId: "user_marge" }],
  ]) {
    assert.equal((await toolManageMembers(store, args, who)).isError, true, JSON.stringify(args));
  }
  assert.equal(asked.filter((r) => r.op === "delete_group").length, 0);
  assert.equal((await toolManageMembers(store, { op: "delete_group", group: "LEADS", confirm: code }, session)).isError, undefined);
  assert.deepEqual(asked.filter((r) => r.op === "delete_group"), [{ op: "delete_group", group: "t-leads" }]);
});
