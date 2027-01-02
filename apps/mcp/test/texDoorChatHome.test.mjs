/**
 * A GROUP CHAT'S OWN HOME AND MAIL, READ BY THE MODEL OVER TEX'S DOOR (`src/http/texMcpDoor.js`,
 * `src/tools/texChatHome.js` `addressChatHomeWhenNamed`; docs/decisions/texting-assistant/chat-homes.md).
 *
 * A chat whose people share a workspace has a grant on that workspace, and its home in `@context-lc` beside it on the
 * pin's setup row. Tex tells the model to name `context: "@context-lc"` to read the home and the mail filed in it
 * (`<home>/email/`). In-process, the turn's `tex_chat_home open` laid that routing on the one store every call of the
 * turn shared. Over the `TexMcp` binding each model call is its own request with its own store, so since the Worker
 * cutover (2026-11-29) the name met the plain opener and every list, read and orient there answered "this connection
 * has no access to that context" (Tex Devs' 2 PM check-in, 2026-11-29).
 *
 * These hold, over the real door with the chat's own token:
 *   - `@context-lc` on a model's call opens the chat's own home: list, read, search, orient and the chat's mail;
 *   - nothing else in the pin opens through it: another chat's home and the pin's own notes stay unreadable;
 *   - a 1:1 grant and a group grant with no home still get the plain refusal for the name;
 *   - Tex's `tex_chat_home` `do: "mail"` answers the chat's own mail newest first, with sender, subject and sent time,
 *     `since` narrows it, and no argument reaches another chat's mail.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-30):
 *
 *   `serveTexMcp` without `addressChatHomeWhenNamed`
 *     → "the model's call naming @context-lc reads the chat's own home and mail" fails (no access to that context)
 *   `addressChatHomeWhenNamed` routing every name to the home
 *     → "every other name is routed as before" fails
 *   `serveBatch` without `addressChatHomeWhenNamed`
 *     → "in a batch of a turn's calls too ..." fails
 *   `chatMail` ignoring `since`
 *     → "the chat's own mail reads newest first ..." fails
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { TEX_MCP_BATCH_PATH } from "../src/http/texMcpDoor.js";
import { createControlPlaneStub, CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createS3Backend } from "./controlPlaneStub.mjs";
import { BUILTIN_ALLOWED } from "./agentModelFixture.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { chatRulesFor, guestRulesFor } from "./texHomeOnlyFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-door-home.test";
const TOKEN_CHAT = `cat_door_home_chat_${"0".repeat(21)}`;
const TOKEN_NO_HOME = `cat_door_home_none_${"0".repeat(21)}`;
const TOKEN_PERSON = `cat_door_home_solo_${"0".repeat(21)}`;
const HOME = "tex/groups/orbit-lamp-river";
const OTHER_HOME = "tex/groups/maple-stone-harbor";
const ROW = "#00000000-0000-7000-8000-0000000000c1";
const CHAT_KEY = "c".repeat(64);
const MAIL = `${HOME}/email/0f3a9c.md`;
const OLDER_MAIL = `${HOME}/email/7b21d0.md`;

/** A filed email's note, as the email Worker writes its front matter (`infra/email-worker/src/note.ts`). */
const emailNote = (sender, subject, sent, marker) =>
  ["---", 'origin: "inbound-email"', 'context-kind: "group"', `source-created-at: ${JSON.stringify(sent)}`, `sender: ${JSON.stringify(sender)}`, `subject: ${JSON.stringify(subject)}`, "---", "", `# Email from ${sender}`, "", marker, ""].join("\n");

const storage = (bucket) => ({
  provider: "s3",
  status: "active",
  endpoint: S3_ENDPOINT,
  region: "auto",
  bucket,
  accessKeyId: "AKIAEXAMPLEEXAMPLEDH",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEDH",
  forcePathStyle: true,
  capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
});

let restore;
let env;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  const restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  const restoreControlPlane = controlPlane.install();
  restore = () => (restoreControlPlane(), restoreS3());
  controlPlane.serveTreesFrom(null, { s3 });
  env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, TEX_STORE: texStoreNamespace().namespace, DAY_SUMMARIES: "off" };
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_door_team", "door-team", storage("tenant-door-team"), { kind: "shared" });
  controlPlane.addWorkspace("ws_door_pin", "context-lc", storage("tenant-door-pin"), { kind: "shared" });
  controlPlane.holdRules("ws_door_pin", chatRulesFor(HOME, OTHER_HOME));
  controlPlane.holdSetupRules("ws_door_pin", chatRulesFor(HOME, OTHER_HOME));
  controlPlane.holdGuestRules("ws_door_pin", guestRulesFor({ [HOME]: ROW }));
  controlPlane.setBuiltinVerdict("ws_door_pin", BUILTIN_ALLOWED);
  controlPlane.holdRules("ws_door_team", { etag: "rules-door-team-1", accessVersion: 1, folders: [{ prefix: "notes", visibility: "team" }], notes: [] });
  const team = s3.bucketFor("tenant-door-team");
  team.set("notes/standup.md", { body: "# Standup\n\nTEAM-MARKER\n", etag: "t1" });
  const pin = s3.bucketFor("tenant-door-pin");
  pin.set(`${HOME}/about.md`, { body: "# About us\n\nWe build Tex.\n", etag: "p1" });
  pin.set(MAIL, { body: emailNote("news@example.com", "Weekly digest", "2026-11-29T18:30:00.000Z", "CHAT-MAIL-MARKER"), etag: "p2" });
  pin.set(OLDER_MAIL, { body: emailNote("host@example.com", "Brunch on Sunday?", "2026-11-27T15:00:00.000Z", "OLDER-MAIL-MARKER"), etag: "p5" });
  pin.set(`${OTHER_HOME}/email/9e9e9e.md`, { body: emailNote("spy@example.com", "THEIR-MAIL-SUBJECT", "2026-11-30T09:00:00.000Z", "THEIR-MAIL"), etag: "p6" });
  pin.set(`${OTHER_HOME}/secret.md`, { body: "# Theirs\n\nOTHER-CHAT-MARKER\n", etag: "p3" });
  pin.set("ops/private.md", { body: "# Ops\n\nOPS-MARKER\n", etag: "p4" });
  const pinRow = { workspaceId: "ws_door_pin", role: "editor", grantedNames: ["#reads-as-guest", "#reads-as-chat", ROW, `${ROW}!edit`], setupOnly: true };
  const group = { workspaceId: "ws_door_team", role: "editor", scopes: ["context:read", "context:write"], clientId: "context_texts_group", clientName: "Tex (group chats)", userId: "user_door", texChatId: CHAT_KEY };
  // A chat whose people share @door-team: its grant is on that workspace, its home on the pin's setup row.
  await controlPlane.addGrant({ ...group, accessToken: TOKEN_CHAT, alsoMemberOf: [{ ...pinRow, chatHome: HOME }] });
  // The same chat before it had a home: the pin's setup row and nothing to open there.
  await controlPlane.addGrant({ ...group, accessToken: TOKEN_NO_HOME, alsoMemberOf: [pinRow] });
  // A person's own texts: no chat, no home.
  await controlPlane.addGrant({ workspaceId: "ws_door_team", role: "owner", scopes: ["context:read", "context:write", "context:private"], clientId: "context_texts", userId: "user_door", accessToken: TOKEN_PERSON });
});
after(() => restore?.());

/** One of Tex's own actions over the binding, as `callTexAction` sends it. */
async function action(token, name, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request("https://context-mcp/tex-mcp/action", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
    ctx,
  );
  const body = await response.json().catch(() => null);
  await settle();
  assert.equal(response.status, 200);
  return body?.result ?? null;
}

/** One model tool call over the `TexMcp` binding, as Tex's Worker sends it, each its own request. */
async function call(token, name, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request("https://context-mcp/tex-mcp/call", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: { legacy: true } } }),
    }),
    env,
    ctx,
  );
  const body = await response.json().catch(() => null);
  await settle();
  assert.equal(response.status, 200);
  return body?.result ?? null;
}

const textOf = (result) => (Array.isArray(result?.content) ? result.content.map((part) => part?.text ?? "").join("") : "");
const NO_ACCESS = /no access to that context/;

test("the model's call naming @context-lc reads the chat's own home and mail", async () => {
  const listed = await call(TOKEN_CHAT, "list_notes", { context: "@context-lc", prefix: `${HOME}/email/` });
  assert.notEqual(listed?.isError, true, textOf(listed));
  assert.match(textOf(listed), /0f3a9c/);
  const mail = await call(TOKEN_CHAT, "read_note", { context: "@context-lc", path: MAIL });
  assert.notEqual(mail?.isError, true, textOf(mail));
  assert.match(textOf(mail), /CHAT-MAIL-MARKER/);
  const about = await call(TOKEN_CHAT, "read_note", { context: "context-lc", path: `${HOME}/about.md` });
  assert.match(textOf(about), /We build Tex/);
  const oriented = await call(TOKEN_CHAT, "orient", { context: "@context-lc" });
  assert.notEqual(oriented?.isError, true, textOf(oriented));
  assert.doesNotMatch(textOf(oriented), NO_ACCESS);
  // The chat's own workspace is still the default.
  assert.match(textOf(await call(TOKEN_CHAT, "read_note", { path: "notes/standup.md" })), /TEAM-MARKER/);
});

test("every other name is routed as before", async () => {
  assert.match(textOf(await call(TOKEN_CHAT, "read_note", { context: "@door-team", path: "notes/standup.md" })), /TEAM-MARKER/);
  const elsewhere = await call(TOKEN_CHAT, "read_note", { context: "@nobody-here", path: "notes/standup.md" });
  assert.equal(elsewhere?.isError, true);
  assert.match(textOf(elsewhere), NO_ACCESS);
});

test("nothing else in the pin opens through the name: another chat's home and the pin's own notes stay shut", async () => {
  for (const path of [`${OTHER_HOME}/secret.md`, "ops/private.md"]) {
    const answer = await call(TOKEN_CHAT, "read_note", { context: "@context-lc", path });
    assert.equal(answer?.isError, true, path);
    assert.doesNotMatch(textOf(answer), /OTHER-CHAT-MARKER|OPS-MARKER/);
  }
  const listed = textOf(await call(TOKEN_CHAT, "list_notes", { context: "@context-lc" }));
  assert.doesNotMatch(listed, /maple-stone-harbor|ops\/private/);
  const found = textOf(await call(TOKEN_CHAT, "search", { context: "@context-lc", query: "OTHER-CHAT-MARKER OPS-MARKER" }));
  assert.doesNotMatch(found, /OTHER-CHAT-MARKER|OPS-MARKER|maple-stone-harbor|ops\/private/);
});

test("a grant with no home, and a person's own texts, get the plain refusal for the name", async () => {
  for (const token of [TOKEN_NO_HOME, TOKEN_PERSON]) {
    const answer = await call(token, "list_notes", { context: "@context-lc" });
    assert.equal(answer?.isError, true);
    assert.match(textOf(answer), NO_ACCESS);
  }
});

test("the chat's own mail reads newest first, with sender, subject and when sent, and only since a time when asked", async () => {
  const all = await action(TOKEN_CHAT, "tex_chat_home", { do: "mail" });
  assert.notEqual(all?.isError, true, textOf(all));
  assert.equal(all.structuredContent.folder, `${HOME}/email/`);
  assert.deepEqual(all.structuredContent.mail, [
    { path: MAIL, from: "news@example.com", subject: "Weekly digest", sent_at: "2026-11-29T18:30:00.000Z" },
    { path: OLDER_MAIL, from: "host@example.com", subject: "Brunch on Sunday?", sent_at: "2026-11-27T15:00:00.000Z" },
  ]);
  assert.doesNotMatch(textOf(all), /THEIR-MAIL|spy@example|maple-stone-harbor/, "another chat's mail is never in it");
  const since = await action(TOKEN_CHAT, "tex_chat_home", { do: "mail", since: "2026-11-28T00:00:00Z" });
  assert.deepEqual(since.structuredContent.mail.map((entry) => entry.path), [MAIL]);
  assert.equal((await action(TOKEN_CHAT, "tex_chat_home", { do: "mail", limit: 1 })).structuredContent.shown, 1);
  assert.equal((await action(TOKEN_CHAT, "tex_chat_home", { do: "mail", since: "last week" })).isError, true);
  // Arguments name no home: whatever is passed, the mail is this grant's.
  const named = await action(TOKEN_CHAT, "tex_chat_home", { do: "mail", folder: OTHER_HOME, home: OTHER_HOME });
  assert.doesNotMatch(textOf(named), /THEIR-MAIL|spy@example/);
});

test("a grant with no home, and a person's own texts, read no chat mail", async () => {
  for (const token of [TOKEN_NO_HOME, TOKEN_PERSON]) {
    const answer = await action(token, "tex_chat_home", { do: "mail" });
    assert.equal(answer?.isError, true);
    assert.doesNotMatch(textOf(answer), /CHAT-MAIL-MARKER|news@example/);
  }
});

test("in a batch of a turn's calls too, @context-lc is the chat's own home", async () => {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request(`https://context-mcp${TEX_MCP_BATCH_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN_CHAT}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/batch",
        params: {
          calls: [
            { kind: "call", name: "list_notes", arguments: { context: "@context-lc", prefix: `${HOME}/email/` }, legacy: true },
            { kind: "call", name: "read_note", arguments: { context: "@context-lc", path: `${OTHER_HOME}/secret.md` }, legacy: true },
          ],
        },
      }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  await settle();
  assert.equal(response.status, 200);
  const [listed, other] = body.result.answers.map((answer) => answer.result);
  assert.notEqual(listed?.isError, true, textOf(listed));
  assert.match(textOf(listed), /0f3a9c/);
  assert.equal(other?.isError, true);
  assert.doesNotMatch(textOf(other), /OTHER-CHAT-MARKER/);
});
