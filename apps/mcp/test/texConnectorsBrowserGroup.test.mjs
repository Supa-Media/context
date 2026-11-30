/**
 * A browser profile asked through the door (`tex_connectors` `browser_profile`, `browser_profile_forget`) is the grant's
 * own browser's, never the tags a call names (`texConnectors.js`, `grantChat.js` `grantBrowserOf`). Until 2026-11-29 both
 * reads took `owner` and `chat` from the call: a group chat's grant that knew another chat's key could ask for a profile
 * under a fresh owner with that chat's hash, and the control plane, filing it, released every earlier profile of that
 * chat (`browserProfiles.ts` `keepProfile`): the other chat's saved sign-ins at Browserbase were gone. A person's grant
 * could likewise name any owner tag. These are the attacks, and the grants' own browsers still answer.
 *
 * ## Sabotage record
 *
 * Run as a temporary local edit and reverted (2026-11-29): `browser_profile` passing the call's `owner` and `chat`
 * through again: all four tests fail.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction } from "../src/tools/session.js";
import { browserOwner, groupBrowserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";

const SECRET = "test-gateway-secret";
const CHAT_A = "a".repeat(64);
const PEOPLE_A = "b".repeat(64);
const CHAT_B = "c".repeat(64);
const PEOPLE_B = "d".repeat(64);
const PEOPLE = new Map([[CHAT_A, PEOPLE_A], [CHAT_B, PEOPLE_B]]);
const ENV = {
  GATEWAY_SECRET: SECRET,
  TEXTING: { pageJobs: async ({ chat }) => ({ now: Date.now(), jobs: [], ...(PEOPLE.has(chat?.groupKey) ? { people: PEOPLE.get(chat.groupKey) } : {}) }) },
};

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function profileStore() {
  const calls = [];
  const store = {
    env: ENV,
    browserProfiles: {
      get: async (...args) => (calls.push(["get", ...args]), { profileId: "p1", created: false }),
      forget: async (...args) => (calls.push(["forget", ...args]), { ok: true }),
    },
  };
  return { store, calls };
}

const groupSession = (texChatId) => ({ scope: "team", scopes: ["context:read", "context:write"], workspaceId: "ws_team", accessToken: "token_group", actorUserId: "user_a", actorClientId: "context_texts_group", role: "owner", texChatId });
const personSession = (userId = "user_a") => ({ scope: "private", scopes: ["context:read", "context:write", "context:private"], workspaceId: "ws_1", accessToken: `token_${userId}`, actorUserId: userId, actorClientId: "context_texts", role: "owner" });
const ask = (store, session, args) => callTexAction({ name: "tex_connectors", arguments: args }, store, session);

test("a group chat's grant naming another chat's hash asks for and releases no profile of it", async () => {
  const { store, calls } = profileStore();
  const chatB = await sha256Hex(`tex-chat:${CHAT_B}`);
  const ownerB = await groupBrowserOwner(ENV, { key: CHAT_B, members: PEOPLE_B });
  for (const owner of ["f".repeat(64), ownerB, await groupBrowserOwner(ENV, { key: CHAT_A, members: PEOPLE_A })]) {
    const result = await ask(store, groupSession(CHAT_A), { read: "browser_profile", owner, chat: chatB });
    assert.equal(result.isError, true, owner);
  }
  assert.equal((await ask(store, groupSession(CHAT_A), { read: "browser_profile_forget", owner: ownerB })).isError, true);
  assert.deepEqual(calls, [], "the control plane was never asked");
});

test("a group chat's grant gets its own chat's profile, and nothing with no people kept", async () => {
  const { store, calls } = profileStore();
  const own = await groupBrowserOwner(ENV, { key: CHAT_A, members: PEOPLE_A });
  const chatA = await sha256Hex(`tex-chat:${CHAT_A}`);
  const found = await ask(store, groupSession(CHAT_A), { read: "browser_profile", owner: own, chat: chatA });
  assert.notEqual(found.isError, true);
  assert.equal(found.structuredContent.answer.profileId, "p1");
  assert.notEqual((await ask(store, groupSession(CHAT_A), { read: "browser_profile_forget", owner: own })).isError, true);
  assert.deepEqual(calls, [["get", own, chatA, null], ["forget", own]]);
  const fresh = "e".repeat(64);
  assert.equal((await ask(store, groupSession(fresh), { read: "browser_profile", owner: own, chat: await sha256Hex(`tex-chat:${fresh}`) })).isError, true);
});

test("a person's grant reaches only their own browser's profile, never a group's or another tag", async () => {
  const { store, calls } = profileStore();
  const own = await browserOwner(ENV, "user_a");
  const other = await browserOwner(ENV, "user_b");
  assert.equal((await ask(store, personSession(), { read: "browser_profile", owner: other, chat: null })).isError, true);
  assert.equal((await ask(store, personSession(), { read: "browser_profile", owner: own, chat: await sha256Hex(`tex-chat:${CHAT_B}`) })).isError, true);
  assert.equal((await ask(store, personSession(), { read: "browser_profile_forget", owner: other })).isError, true);
  assert.deepEqual(calls, []);
  assert.notEqual((await ask(store, personSession(), { read: "browser_profile", owner: own, chat: null })).isError, true);
  assert.notEqual((await ask(store, personSession(), { read: "browser_profile_forget", owner: own })).isError, true);
  assert.deepEqual(calls, [["get", own, null, null], ["forget", own]]);
});

test("a Browser Use browser asks for its own vendor's profile, and no other provider is passed on", async () => {
  const { store, calls } = profileStore();
  const own = await browserOwner(ENV, "user_a");
  assert.notEqual((await ask(store, personSession(), { read: "browser_profile", owner: own, chat: null, provider: "browser-use" })).isError, true);
  assert.equal((await ask(store, personSession(), { read: "browser_profile", owner: own, chat: null, provider: "elsewhere" })).isError, true);
  assert.deepEqual(calls, [["get", own, null, "browser-use"]]);
});

test("any other grant has no browser profile at all", async () => {
  const { store, calls } = profileStore();
  const routine = { ...personSession(), actorClientId: "context_routines" };
  assert.equal((await ask(store, routine, { read: "browser_profile", owner: await browserOwner(ENV, "user_a"), chat: null })).isError, true);
  assert.deepEqual(calls, []);
});
