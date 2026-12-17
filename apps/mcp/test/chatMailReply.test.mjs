/**
 * A reply to mail a group chat's Tex sent (Tex request for Seyi, 2026-11-29: a reply to mail a group chat's Tex sent
 * goes through that chat's check-in, never straight into the chat). The chat's Tex sends note mail unjoined, signed as
 * its chat, and keeps a mailbox on the note (`tools/notes/mail.js`, `texSeat`); a line to that mailbox wakes the chat's
 * check-in through the control plane (`mail/deliver.js` `wakeChats`, `askChatMail`). Nothing is posted to the chat.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `wakeChats` without the `own !== true` filter → "the chat's own mailbox, and any own one, never wakes".
 *  2. `wakeChats` ignoring `line.to` → "a line to another name does not wake the chat".
 *  3. the send-side `texSeat` call removed → "a group chat's Tex keeps a mailbox when it sends unjoined".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { deliverMail } from "../src/mail/deliver.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const PATH = "projects/growth/mail/tex-group-chats.md";
const CHAT = "mb_abcdefgh12";
const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "projects", vis: "team" }];

const line = (fields = {}) => ({ path: PATH, at: "2026-11-29T10:00:00.000Z", from: "architect", app: "Architect (@nora)", to: "tex-group-chats", toOwner: null, mailKind: "note", text: "status?", ...fields });
const chatBox = { mailboxId: CHAT, name: "tex-group-chats", chat: true, own: false };

/** A delivery env whose texting Worker must never be asked: a chat's line goes to its check-in, not a job. */
function deliveryEnv() {
  const calls = [];
  return { env: { TEXTING: { mailDeliver: async (call) => (calls.push(call), { taken: true }) } }, calls };
}

test("a reply to a group chat's Tex wakes its check-in, never the chat, and names the chat", async () => {
  const { env, calls } = deliveryEnv();
  const asked = [];
  const mail = { jobMailboxes: async () => [chatBox], askChat: async (path, mailboxId) => (asked.push([path, mailboxId]), true) };
  assert.deepEqual(await deliverMail(env, mail, line()), ["tex-group-chats"]);
  assert.deepEqual(asked, [[PATH, CHAT]]);
  assert.deepEqual(calls, [], "the texting Worker's job delivery is never used for a chat");
});

test("a line to everyone also wakes the chat's check-in", async () => {
  const { env } = deliveryEnv();
  const asked = [];
  const mail = { jobMailboxes: async () => [chatBox], askChat: async (path, mailboxId) => (asked.push(mailboxId), true) };
  assert.deepEqual(await deliverMail(env, mail, line({ to: "everyone" })), ["tex-group-chats"]);
  assert.deepEqual(asked, [CHAT]);
});

test("the chat's own line, and an own mailbox, never wake the chat", async () => {
  const { env } = deliveryEnv();
  const asked = [];
  const askChat = async (_path, mailboxId) => (asked.push(mailboxId), true);
  const mail = { jobMailboxes: async () => [chatBox], askChat };
  assert.deepEqual(await deliverMail(env, mail, line({ from: "tex-group-chats", to: "everyone" })), [], "its own line");
  const own = { jobMailboxes: async () => [{ ...chatBox, own: true }], askChat };
  assert.deepEqual(await deliverMail(env, own, line({ to: "tex-group-chats" })), [], "an own mailbox is never woken");
  assert.deepEqual(asked, []);
});

test("a line to another name does not wake the chat", async () => {
  const { env } = deliveryEnv();
  const asked = [];
  const mail = { jobMailboxes: async () => [chatBox], askChat: async (_path, mailboxId) => (asked.push(mailboxId), true) };
  assert.deepEqual(await deliverMail(env, mail, line({ to: "builder" })), []);
  assert.deepEqual(asked, []);
});

test("a refused or failing wake delivers nothing and never fails the send", async () => {
  const { env } = deliveryEnv();
  const refused = { jobMailboxes: async () => [chatBox], askChat: async () => false };
  assert.deepEqual(await deliverMail(env, refused, line()), []);
  const down = { jobMailboxes: async () => [chatBox], askChat: async () => { throw new Error("down"); } };
  assert.deepEqual(await deliverMail(env, down, line()), []);
  assert.deepEqual(await deliverMail(env, { jobMailboxes: async () => [chatBox] }, line()), [], "no askChat, no wake");
});

/** A note on a memory store, served as a shared workspace's, with the actor and mail seat the test sets. */
async function world(clientId) {
  const base = createMemoryStore();
  await base.put("areas/about.md", "---\nowner: \"@nora\"\n---\n\n# Areas\n");
  await base.put(PATH, "---\nrole: mail\n---\n\n# Tex group chats\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "projects", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Tex · group chat", clientName: "Tex", clientId, grantId: "grant-chat", role: "editor", name: "tex-group-chats" };
  const seats = [];
  store.mail = { texSeat: async (path) => (seats.push(path), null), deliver: async () => [] };
  return { store, seats };
}

test("a group chat's Tex sending unjoined keeps its chat mailbox on the note, once", async () => {
  const { store, seats } = await world("context_texts_group");
  const result = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: PATH, mail: { text: "Ready when you are.", to: "everyone", used: 0 } });
  assert.equal(result.isError, undefined, JSON.stringify(result.content));
  assert.deepEqual(seats, [PATH]);
});

test("a 1:1 Tex sending as tex does not take the group chat's seat (existing behaviour)", async () => {
  const { store, seats } = await world("context_texts");
  store.actor.name = "@nora";
  await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: PATH, mail: { text: "hi", to: "architect" } });
  assert.deepEqual(seats, []);
});
