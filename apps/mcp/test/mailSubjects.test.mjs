/**
 * New Agent Mail's rules for what a person sends (`tools/notes/mailThread.js` `fileLine`, `tools/notes/mailPerson.js`,
 * SUPA-292): a new thread needs a subject and a message, from people as from bots, and a person closes or renames only
 * threads of their own mail. All of it is behind the switch, and off it nothing changes.
 *
 * ## Sabotage record
 *
 * Passing `subjects: false` from `mail.js` fails "a new thread without a subject is refused". Dropping the
 * `personThreadRefusal` call fails "a person cannot close a thread between two bots". Reading the switch as always on
 * fails "with the switch off".
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import { NEEDS_MESSAGE, NEEDS_SUBJECT, fileLine } from "../src/tools/notes/mailThread.js";
import { appSigner, isPersonConnection, personThreadRefusal } from "../src/tools/notes/mailPerson.js";
import { isOwnThread } from "../src/mail/ownMail.js";
import { checkEntry } from "../src/tools/notes/botBind.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { MAIL_ROWS_ON } from "./mailRowsWorld.mjs";

/** Each worker test writes in a note of its own. */
let BOX = "1-projects/caps/mail/nora.md";
const T0 = "2026-12-20T10:00:00.000Z";
const T1 = "2026-12-20T10:05:00.000Z";

/* ------------------------------- the rule ------------------------------- */

const line = (over) => fileLine({ events: [], path: BOX, from: "claude", mailKind: "note", text: "Can you look?", topic: undefined, replyTo: null, bot: false, subjects: true, ...over });

test("a new thread needs a subject and a message, from a person as from a bot", () => {
  assert.deepEqual(line({}), { error: NEEDS_SUBJECT });
  assert.deepEqual(line({ from: "@nora" }), { error: NEEDS_SUBJECT });
  assert.match(line({ bot: true, from: "atlas" }).error, /Add topic/);
  for (const text of ["", "  \n "]) assert.deepEqual(line({ topic: "Launch", text }), { error: NEEDS_MESSAGE });
  assert.deepEqual(line({ topic: "Launch" }), { replyTo: null, text: "[topic: Launch] Can you look?" });
  assert.match(line({ topic: "   " }).error, /topic is empty/);
});

test("a reply, an ordinary note's mail and Tex's own connections need no subject", () => {
  const events = [{ kind: "mail", at: T0, thread: "t_8f2a", replyTo: null, from: "@nora", to: "atlas", text: "hi" }];
  assert.deepEqual(line({ events, replyTo: "t_8f2a" }), { replyTo: T0, text: "Can you look?" });
  assert.deepEqual(line({ path: "1-projects/caps/plan.md" }), { replyTo: null, text: "Can you look?" });
  assert.deepEqual(line({ from: "tex", tex: true }), { replyTo: null, text: "Can you look?" });
});

test("with the switch off a person's line without a subject is filed as before", () => {
  assert.deepEqual(line({ subjects: false }), { replyTo: null, text: "Can you look?" });
  assert.deepEqual(line({ subjects: false, from: "@nora" }), { replyTo: null, text: "Can you look?" });
});

test("Context's own writers, which append without asking, already open their threads with a subject", () => {
  // `data/sync/bugRouting.js` is held by its own test (`bugRoutingMail.test.mjs`); `mailLeave.js` writes no message.
  assert.match(checkEntry("# Mail\n", T0).text, /^\[topic: Setup check\] \S/);
});

/* ------------------------------ whose thread ------------------------------ */

test("a thread is a person's own when their handle, signing name or position is in it", () => {
  const between = { chat: "inbox/mail/direct/bot-atlas--bot-birch.md", names: ["atlas", "birch"] };
  assert.equal(isOwnThread(between, ["@nora", "claude"]), false);
  assert.equal(isOwnThread({ ...between, names: ["atlas", "@Nora"] }, ["@nora"]), true);
  assert.equal(isOwnThread({ chat: "inbox/mail/direct/pos-1--pos-4.md", names: ["atlas"] }, ["pos-4"]), true);
  assert.equal(isOwnThread({ chat: "pos-1--pos-4", names: ["atlas"] }, ["pos-41"]), false);
  assert.equal(isOwnThread({ chat: "n1", names: ["atlas", "role:pos-7"] }, ["pos-7"]), true);
  assert.equal(isOwnThread({ chat: "n1", names: ["atlas", "everyone", null] }, ["everyone", ""]), false, "mail to everyone is nobody's own");
});

const person = (over = {}) => ({ actor: { clientId: "mcp_client_1", userId: "user_nora", name: "@nora", ...over } });

test("who speaks for a person comes from the session: no bot, helper, job or Tex", () => {
  const nobody = { bots: [], helper: null };
  assert.equal(isPersonConnection(person(), nobody), true);
  assert.equal(isPersonConnection(person(), { bots: [{ bot: "atlas" }], helper: null }), false);
  assert.equal(isPersonConnection(person(), { bots: [], helper: { mail: "x" } }), false);
  assert.equal(isPersonConnection({ ...person(), mailTurn: { job: "j1" } }, nobody), false);
  assert.equal(isPersonConnection(person({ clientId: "context_texts" }), nobody), false);
  assert.equal(isPersonConnection(person({ userId: undefined }), nobody), false);
  // Only the app signs with the handle; an AI client signs as itself.
  assert.equal(appSigner(person({ clientId: "context_console" }), nobody), "@nora");
  assert.equal(appSigner(person(), nobody), null);
});

test("a person renames a thread in a position they hold, and not one in a position they do not", async () => {
  const events = [{ kind: "mail", at: T0, thread: "t_8f2a", replyTo: null, from: "atlas", to: "role:pos-4", text: "hi" }];
  const ask = { path: "inbox/mail/direct/pos-1--pos-4.md", events, root: T0, from: "@nora" };
  const holding = (answer) => ({ ...person(), objectBots: { position: async (action, who) => (assert.deepEqual([action, who], ["acts", { by: "user_nora", human: true }]), answer) } });
  assert.equal(await personThreadRefusal(holding({ ok: true, position: "pos-4" }), ask), null);
  assert.equal(await personThreadRefusal(holding({ ok: false, error: "which", positions: ["pos-1", "pos-9"] }), ask), null);
  for (const answer of [{ ok: true, position: "pos-9" }, { ok: false, error: "access" }, { ok: false, error: "which", positions: ["pos-9"] }, null]) {
    assert.match(await personThreadRefusal(holding(answer), ask), /not yours to rename/);
  }
});

/* --------------------------- through the worker --------------------------- */

const TOKEN = `cat_subjects_nora${"0".repeat(24)}`;
const APP = `cat_console_nora_${"0".repeat(24)}`;
let bucket;
let restore = [];
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

before(async () => {
  const S3 = "https://s3.example-mail-subjects.test";
  const controlPlane = createControlPlaneStub();
  const s3 = createS3Backend(S3);
  restore = [s3.install(), controlPlane.install()];
  const binding = {
    provider: "s3",
    endpoint: S3,
    region: "auto",
    bucket: "mail-subjects",
    accessKeyId: "AKIAEXAMPLEEXAMPLESU",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLESU",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
  controlPlane.addWorkspace("ws_subjects", "subjectteam", binding, { kind: "shared" });
  controlPlane.addWorkspace("ws_nora", "nora", { ...binding, bucket: "mail-subjects-nora" }, { kind: "personal" });
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  bucket = s3.bucketFor("mail-subjects");
  bucket.set("privacy.md", {
    body: "---\nrole: privacy-manifest\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\nfolder_defaults:\n  1-projects: team\n\nnote_overrides:\n  # none\n```\n\n<!-- END BRAIN PRIVACY RULES -->\n",
    etag: "p0",
  });
  const scopes = ["context:read", "context:write"];
  await controlPlane.addGrant({ workspaceId: "ws_subjects", role: "owner", userId: "user_nora", alsoMemberOf: [{ workspaceId: "ws_nora", role: "owner" }], accessToken: TOKEN, scopes, clientId: "c_claude", clientName: "Claude" });
  await controlPlane.addGrant({ workspaceId: "ws_subjects", role: "owner", userId: "user_nora", alsoMemberOf: [{ workspaceId: "ws_nora", role: "owner" }], accessToken: APP, scopes, clientId: "context_console", clientName: "Context" });
});
after(() => restore.reverse().forEach((undo) => undo?.()));

async function send(token, args, on = true) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write", arguments: { path: BOX, action: "mail", args } } }),
    }),
    on ? { ...env, ...MAIL_ROWS_ON } : env,
    ctx,
  );
  const body = JSON.parse(await response.text());
  await settle();
  assert.equal(body?.error, undefined, "the call itself failed");
  return { text: body?.result?.content?.[0]?.text || body?.error?.message || "", isError: Boolean(body?.result?.isError) };
}

const lines = () => mail.parseMail(bucket.get(BOX)?.body ?? "").events.filter((event) => event.kind === "mail");
let made = 0;
function start(...entries) {
  BOX = `1-projects/caps/mail/box-${(made += 1)}.md`;
  let text = "# Mail\n";
  for (const entry of entries) text = comments.applyChanges(text, mail.appendMail(text, { kind: "mail", ...entry }).changes);
  bucket.set(BOX, { body: text, etag: `e${Math.random()}` });
  return lines().map((event) => event.thread);
}

test("through the worker: a new thread without a subject is refused in plain words, and a reply is not", async () => {
  const [thread] = start({ at: T0, from: "atlas", to: "everyone", text: "[topic: Launch] Ready?" });
  const refused = await send(TOKEN, { text: "Quick one", used: 0 });
  assert.ok(refused.isError);
  assert.equal(refused.text.split("\n")[0], NEEDS_SUBJECT);
  const empty = await send(TOKEN, { text: " ", topic: "Pricing", used: 0 });
  assert.ok(empty.isError);
  assert.match(empty.text, /text is required/);
  assert.equal(lines().length, 1, "nothing landed");
  const reply = await send(TOKEN, { text: "Yes", reply_to: thread, used: 0 });
  assert.ok(!reply.isError, reply.text);
  const opened = await send(TOKEN, { text: "What do we charge?", topic: "Pricing", used: 0 });
  assert.ok(!opened.isError, opened.text);
  assert.equal(lines().at(-1).topic, "Pricing");
});

test("through the worker: with the switch off, a line without a subject goes through as it does today", async () => {
  start({ at: T0, from: "atlas", to: "everyone", text: "[topic: Launch] Ready?" });
  const sent = await send(TOKEN, { text: "Quick one", used: 0 }, false);
  assert.ok(!sent.isError, sent.text);
  assert.equal(lines().at(-1).topic, null);
});

test("through the worker: in the app a person's mail is signed with their handle, and they rename and close it", async () => {
  start();
  const opened = await send(APP, { text: "What do we charge?", topic: "Pricing" });
  assert.ok(!opened.isError, opened.text);
  const [opener] = lines();
  assert.equal(opener.from, "@nora");
  const renamed = await send(APP, { rename: opener.thread, topic: "Pricing for teams" });
  assert.ok(!renamed.isError, renamed.text);
  const closed = await send(APP, { close: opener.thread, reason: "settled" });
  assert.ok(!closed.isError, closed.text);
  const [thread] = threads.threadsOf(mail.parseMail(bucket.get(BOX).body).events);
  assert.deepEqual([thread.topic, thread.state, thread.closedBy, thread.reason], ["Pricing for teams", "closed", "@nora", "settled"]);
});

test("through the worker: a person cannot rename a thread between two bots, and closes any thread in a note they may edit", async () => {
  const [theirs, mine] = start({ at: T0, from: "atlas", to: "birch", text: "[topic: Deploy] Ship?" }, { at: T1, from: "@nora", to: "atlas", text: "[topic: Budget] Ok?" });
  for (const token of [APP, TOKEN]) {
    const refused = await send(token, { rename: theirs, topic: "Mine now", used: 0 });
    assert.ok(refused.isError);
  }
  assert.equal(lines().length, 2, "nothing landed");
  for (const thread of [mine, theirs]) {
    const closed = await send(APP, { close: thread });
    assert.ok(!closed.isError, closed.text);
    assert.equal(lines().at(-1).mailKind, "close");
  }
});
