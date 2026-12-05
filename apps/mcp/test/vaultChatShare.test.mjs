/**
 * A login saved from a link Tex texted in a group chat (Dev2, 2026-11-12, the
 * Harbor Care chat's Gusto login): the page lets its saver give it to that
 * chat, to the whole workspace, or keep it to themselves, and Tex carries on
 * in the chat once it's saved.
 *
 * Sabotage these and a test here fails:
 *
 *  1. `actorAccessOf` counting any `#chat:` share, not the turn's own chat →
 *     "a login given to one chat is used there and nowhere else".
 *  2. It answering "see" for a chat share → the same test.
 *  3. It counting `createdBy` against the grant's person rather than the
 *     token's own tagger → "only me fills on its saver's own tag, never on
 *     a guest's".
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { actorAccessOf, chatShareTo, CHAT_SHARE_PREFIX } from "../src/vault/access.js";

const CHAT = "a".repeat(64);
const OTHER_CHAT = "b".repeat(64);
const SAVER = "user_nora";
const GROUP = { workspaceId: "ws_crystal", workspaceKind: "shared", userId: SAVER, clientId: "context_texts_group", groupChat: true, groups: [] };

test("a login given to one chat is used there and nowhere else, and never seen", () => {
  assert.equal(chatShareTo(CHAT), `${CHAT_SHARE_PREFIX}${CHAT}`);
  const toChat = { createdBy: "user_ada", people: ["user_ada"], shares: [{ to: chatShareTo(CHAT), level: "use", label: "Group chat with Nora" }] };
  assert.equal(actorAccessOf(toChat, { ...GROUP, chat: CHAT }), "use");
  assert.equal(actorAccessOf(toChat, { ...GROUP, chat: OTHER_CHAT }), null);
  assert.equal(actorAccessOf(toChat, GROUP), null);
  // Even a "see" level from a chat share is only used.
  assert.equal(actorAccessOf({ ...toChat, shares: [{ to: chatShareTo(CHAT), level: "see" }] }, { ...GROUP, chat: CHAT }), "use");
  // A person's own texts never reach a chat's share through it: it names no person or group.
  assert.equal(actorAccessOf(toChat, { ...GROUP, clientId: "context_texts", groupChat: undefined, userId: "user_mom" }), null);
});

test("only me fills on its saver's own tag, never on a guest's or anybody else's", () => {
  const mine = { createdBy: SAVER, people: [SAVER] };
  assert.equal(actorAccessOf(mine, { ...GROUP, chat: CHAT, taggerId: SAVER }), "use");
  // The same grant, a guest's tag: the token carries no tagger, so the saver's own key stays shut.
  assert.equal(actorAccessOf(mine, { ...GROUP, chat: CHAT }), null);
  assert.equal(actorAccessOf(mine, { ...GROUP, chat: CHAT, taggerId: "user_mom" }), null);
  assert.equal(actorAccessOf(mine, { ...GROUP, chat: CHAT, taggerId: "" }), null);
  // A key given to the tagger by someone else is still theirs to give, not the chat's.
  assert.equal(actorAccessOf({ createdBy: "user_ada", people: ["user_ada"], shares: [{ to: SAVER, level: "see" }] }, { ...GROUP, taggerId: SAVER }), null);
});
