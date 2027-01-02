/**
 * What a turn in Tex's own Worker needs of `GATEWAY_SECRET`, which that Worker never holds, made by Context instead:
 * the person's browser tag and their warm copy's key (`tex_session` `seals`), and a group chat's browser tag
 * (`tex_web` op `browser_tag`), from the chat Context holds for that grant (`grantChat.js`). Without them every Worker turn read its setup cold (Tex's warm copy) and opened a
 * browser named by nobody, so no saved sign-in carried on and Context refused to type any saved login into it
 * (`vaultType.js` `ownsBrowser`). These are the attacks: one person's seals are never another's, and never the
 * secret; only a person's own texting grant gets them; a group grant gets only its own chat's tag, never a person's and
 * never another chat's, whatever hashes it passes; and the session the door answers keeps both unlisted, so no copy of
 * it carries them. (The sealing a Tex Worker does with the key is Tex's, in Tex's repository.)
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `sealsFor` binding the warm key to the workspace only (no person): "one person's seals are never another's"
 *    fails.
 * 2. `browserTag` answering a group grant the person's tag, or reading `args.group` where one is given: "a group
 *    chat's grant gets its own chat's tag, never a person's and never another chat's" fails.
 * 3. `tex_session` laying the seals on the session as plain fields: "the session the door answers keeps its seals unlisted" fails.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { texWebAction } from "../src/tools/texWeb.js";
import { browserOwner, groupBrowserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";
import { doorCall } from "./recordedDoor.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-tex-seals.test";
const ANA = `cat_texseal_ana_${"0".repeat(24)}`;
const BEE = `cat_texseal_bee_${"1".repeat(24)}`;
const ANA_GROUP = `cat_texseal_grp_${"2".repeat(24)}`;
const ANA_LOOK = `cat_texseal_look_${"3".repeat(23)}`;
const OTHER_GROUP = `cat_texseal_oth_${"5".repeat(24)}`;
const NEW_GROUP = `cat_texseal_new_${"6".repeat(24)}`;
const CY = `cat_texseal_cy_${"4".repeat(25)}`;
const HEX = "a".repeat(64);
const MEMBERS = "b".repeat(64);
/** Another chat, whose two hashes a grant has learned. */
const OTHER = "c".repeat(64);
const OTHER_MEMBERS = "d".repeat(64);
/** The chats' own inboxes (`TEXTING.pageJobs`): each chat's people hash, as its last turn used it. */
const PEOPLE = new Map([[HEX, MEMBERS], [OTHER, OTHER_MEMBERS]]);
const TEXTING = { pageJobs: async ({ chat }) => ({ now: Date.now(), jobs: [], ...(PEOPLE.has(chat?.groupKey) ? { people: PEOPLE.get(chat.groupKey) } : {}) }) };
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, TEXTING };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLESE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLESE",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

/** The `CONTEXT_MCP` binding as Tex's Worker holds it. */
const binding = {
  async fetch(request) {
    const { ctx, settle } = createWorkerCtx();
    const response = await TexMcp.fetch(request, env, ctx);
    await settle();
    return response;
  },
};
const action = (token, name, args) => doorCall(binding, token, { name, arguments: args }, { action: true });

const restore = [];
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restore.push(s3.install());
  const controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_texseal_ana", "texsealana", storage("texseal-ana"));
  controlPlane.addWorkspace("ws_texseal_bee", "texsealbee", storage("texseal-bee"));
  for (const bucket of ["texseal-ana", "texseal-bee"]) s3.bucketFor(bucket).set("index.md", { body: "# Home", etag: "i0" });
  const scopes = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_texseal_ana", role: "owner", userId: "user_texseal_ana", accessToken: ANA, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texseal_bee", role: "owner", userId: "user_texseal_bee", accessToken: BEE, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texseal_ana", role: "owner", userId: "user_texseal_ana", accessToken: ANA_GROUP, scopes, clientId: "context_texts_group", texChatId: HEX });
  await controlPlane.addGrant({ workspaceId: "ws_texseal_bee", role: "owner", userId: "user_texseal_bee", accessToken: OTHER_GROUP, scopes, clientId: "context_texts_group", texChatId: OTHER });
  // A chat whose inbox keeps no people yet.
  await controlPlane.addGrant({ workspaceId: "ws_texseal_ana", role: "owner", userId: "user_texseal_ana", accessToken: NEW_GROUP, scopes, clientId: "context_texts_group", texChatId: "e".repeat(64) });
  await controlPlane.addGrant({ workspaceId: "ws_texseal_ana", role: "owner", userId: "user_texseal_ana", accessToken: ANA_LOOK, scopes, clientId: "context_heartbeat" });
  // Cy texts Tex from a grant on Ana's workspace: another person in the same one.
  await controlPlane.addGrant({ workspaceId: "ws_texseal_ana", role: "editor", userId: "user_texseal_cy", accessToken: CY, scopes, clientId: "context_texts" });
});
after(() => {
  for (const undo of restore.reverse()) undo?.();
});

test("a person's texting grant gets its own seals: their browser tag and a warm key, never the secret", async () => {
  const seals = (await action(ANA, "tex_session", {})).structuredContent.seals;
  assert.equal(seals.browser, await browserOwner(env, "user_texseal_ana"), "the tag Context checks before it types a login");
  assert.match(seals.warm, /^[A-Za-z0-9+/]{43}=$/);
  const text = JSON.stringify(seals);
  assert.ok(!text.includes(GATEWAY_SECRET), "never the secret");
});

test("one person's seals are never another's", async () => {
  const ana = (await action(ANA, "tex_session", {})).structuredContent.seals;
  const bee = (await action(BEE, "tex_session", {})).structuredContent.seals;
  assert.notEqual(ana.browser, bee.browser);
  assert.notEqual(ana.warm, bee.warm);
  const cy = (await action(CY, "tex_session", {})).structuredContent.seals;
  assert.notEqual(cy.warm, ana.warm, "another person in the same workspace gets a key of their own");
  assert.notEqual(cy.browser, ana.browser);
  assert.deepEqual((await action(ANA, "tex_session", {})).structuredContent.seals, ana, "the same person's, every turn");
});

test("only a person's own texting grant gets seals: a group chat's and a check-in's get none", async () => {
  for (const token of [ANA_GROUP, ANA_LOOK]) {
    const answer = await action(token, "tex_session", {});
    assert.notEqual(answer.isError, true);
    assert.equal(answer.structuredContent.seals, null, token);
  }
});

test("a group chat's grant gets its own chat's tag, never a person's and never another chat's", async () => {
  const own = await groupBrowserOwner(env, { key: HEX, members: MEMBERS });
  const other = await groupBrowserOwner(env, { key: OTHER, members: OTHER_MEMBERS });
  const chat = await action(ANA_GROUP, "tex_web", { op: "browser_tag" });
  assert.equal(chat.structuredContent.tag, own, "the chat Context holds for the grant");
  assert.notEqual(own, await browserOwner(env, "user_texseal_ana"));
  // Another chat's real hashes, and stale or made-up ones for its own: none is read.
  for (const group of [{ key: OTHER, members: OTHER_MEMBERS }, { key: HEX, members: OTHER_MEMBERS }, { key: OTHER }, "x"]) {
    const asked = await action(ANA_GROUP, "tex_web", { op: "browser_tag", group });
    assert.equal(asked.structuredContent.tag, own, JSON.stringify(group));
    assert.notEqual(asked.structuredContent.tag, other);
  }
  assert.equal((await action(OTHER_GROUP, "tex_web", { op: "browser_tag" })).structuredContent.tag, other, "the other chat's grant gets its own");
  assert.equal((await action(NEW_GROUP, "tex_web", { op: "browser_tag", group: { key: HEX, members: MEMBERS } })).structuredContent.tag, null, "no people kept: no tag, and never one named");
  // A person's texting grant gets its own person's tag, whatever group it names.
  const person = await action(ANA, "tex_web", { op: "browser_tag", group: { key: HEX, members: MEMBERS } });
  assert.equal(person.structuredContent.tag, await browserOwner(env, "user_texseal_ana"));
  // A check-in's grant is not a turn's, and a routine's run has no browser, as in-process.
  assert.equal((await action(ANA_LOOK, "tex_web", { op: "browser_tag" })).isError, true);
  const routine = await texWebAction({ op: "browser_tag" }, { actorClientId: "context_routines", actorUserId: "user_texseal_ana" }, { env });
  assert.equal(routine.structuredContent.tag, null);
  // Without the secret (in-process, no door env) no tag is made.
  assert.equal((await texWebAction({ op: "browser_tag" }, { actorClientId: "context_texts", actorUserId: "user_texseal_ana" }, {})).structuredContent.tag, null);
});

test("the session the door answers keeps its seals unlisted, so no copy of it carries them", async () => {
  const answer = (await action(ANA, "tex_session", {})).structuredContent;
  assert.equal(typeof answer.seals.warm, "string");
  assert.equal(answer.seals.browser, await browserOwner(env, "user_texseal_ana"));
  const listed = JSON.stringify(answer.session);
  assert.ok(!listed.includes(answer.seals.warm) && !listed.includes(answer.seals.browser));
  assert.ok(!Object.keys(answer.session).some((name) => name === "warmSeal" || name === "browserTag"));
  const look = (await action(ANA_LOOK, "tex_session", {})).structuredContent;
  assert.equal(look.seals, null);
});
