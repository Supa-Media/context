/**
 * A GROUP CHAT KEEPS ITS MEMORY IN ITS HOME IN THE PIN, AND CAN CHANGE NOTHING ELSE THERE (decided by the owner,
 * 2026-10-31; docs/decisions/texting-assistant/chat-homes.md).
 *
 * The control plane gives a chat with a home its folder on the pin's setup row (`chatHome`), with the row's token to
 * edit beside the pin reader's names, read as a chat reads (`READS_AS_CHAT`). These pin the gateway's half:
 *
 *  - `sessionForChatHome` opens the pin to write only for that: the group client's setup row, a folder beneath the
 *    homes, the chat marker, and a grant that may write; read-only `sessionForSetup` is unchanged;
 *  - a home named anywhere else, or on any other row, is dropped when the session is read;
 *  - `@context-lc` on a tool call opens the home (`src/tools/texChatHome.js`).
 *
 * ## Sabotage record
 *
 *   `sessionForChatHome` without the `READS_AS_CHAT` check → "no chat marker, no door" fails
 *   `CHAT_HOME_PATTERN` loosened to any path → "a home outside the homes folder is dropped" fails
 *   `addressHome` matching no name → "@context-lc on a tool call opens the home" fails
 */
import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveSession, sessionForChatHome, sessionForContext, sessionForSetup, SCOPE_WRITE } from "../src/session.js";


const TOKEN = `cat_group_home_${"0".repeat(24)}`;
const HOME = "tex/groups/orbit-lamp-river";
const ROW = "#00000000-0000-7000-8000-0000000000a1";
const KEY = "a".repeat(64);
const MEMBERS = "b".repeat(64);

function controlPlane({ clientId = "context_texts_group", scopes = ["context:read", "context:write"], pin = {}, chat = {} } = {}) {
  return {
    async resolveSession() {
      return {
        grantId: "grant_group",
        clientId,
        actorUserId: "user_group",
        scopes,
        defaultWorkspaceId: "ws_chat",
        workspaces: [
          { workspaceId: "ws_chat", slug: "studio", role: "editor", kind: "shared", ...chat },
          {
            workspaceId: "ws_pin",
            slug: "context-lc",
            role: "editor",
            kind: "shared",
            grantedNames: ["#reads-as-guest", "#reads-as-chat", ROW, `${ROW}!edit`],
            setupOnly: true,
            chatHome: HOME,
            ...pin,
          },
        ],
      };
    },
  };
}

test("the home door writes the pin, at the setup row's names, and opens no further door", async () => {
  const session = await resolveSession(TOKEN, null, controlPlane());
  const home = sessionForChatHome(session);
  assert.equal(home.workspaceId, "ws_pin");
  assert.equal(home.chatHome, HOME);
  assert.ok(home.scopes.includes(SCOPE_WRITE), "it may write");
  assert.equal(home.scope, "team", "never the private tier");
  assert.ok(home.grantedGroups.has("@#reads-as-chat"));
  // The chat's rules arrive read for it, so the tokens they used are not held again (`grantedGroupsOf`).
  assert.ok(!home.grantedGroups.has(`@${ROW}`));
  assert.equal(home.accessToken, TOKEN, "the same proof, for the control plane's own check");
  assert.equal(sessionForChatHome(home), null);
  assert.equal(sessionForSetup(home), null);
  // The setup door stays read-only, home or not.
  assert.deepEqual(sessionForSetup(session).scopes, ["context:read"]);
  // And the pin is still nothing a tool or URL can address.
  assert.deepEqual(session.workspaces.map((entry) => entry.slug), ["studio"]);
  assert.throws(() => sessionForContext(session, "@context-lc"), (error) => error.status === 403);
});

test("no chat marker, no door", async () => {
  const session = await resolveSession(TOKEN, null, controlPlane({ pin: { grantedNames: ["#reads-as-guest", ROW, `${ROW}!edit`] } }));
  assert.equal(sessionForChatHome(session), null);
});

test("a grant that may not write gets no door", async () => {
  const session = await resolveSession(TOKEN, null, controlPlane({ scopes: ["context:read"] }));
  assert.equal(sessionForChatHome(session), null);
});

test("a home outside the homes folder is dropped", async () => {
  for (const chatHome of ["guides", "tex/groups", "tex/groups/a/b", "tex/groups/../guides", "Tex/Groups/orbit-lamp", "tex/groupsx/orbit-lamp"]) {
    const session = await resolveSession(TOKEN, null, controlPlane({ pin: { chatHome } }));
    assert.equal(sessionForChatHome(session), null, chatHome);
  }
});

test("a home on any other row, or for any other client, opens nothing", async () => {
  const listed = await resolveSession(TOKEN, null, controlPlane({ pin: { chatHome: undefined }, chat: { chatHome: HOME } }));
  assert.equal(sessionForChatHome(listed), null);
  assert.equal(listed.workspaces[0].chatHome, undefined);
  const other = await resolveSession(TOKEN, null, controlPlane({ clientId: "context_texts" }));
  assert.equal(sessionForChatHome(other), null);
});

test("@context-lc on a tool call opens the home, and every other name is routed as before", async () => {
  const { addressChatHome: addressHome } = await import("../src/tools/texChatHome.js");
  const home = { folder: HOME, session: { workspaceId: "ws_pin", chatHome: HOME }, store: { home: true } };
  const asked = [];
  const store = { openContext: async (name) => (asked.push(name), { session: { name }, store: { home: false } }) };
  addressHome(store, home);
  for (const name of ["@context-lc", "context-lc", "@Context-LC"]) assert.equal((await store.openContext(name)).store.home, true, name);
  assert.equal((await store.openContext("@studio")).store.home, false);
  assert.deepEqual(asked, ["@studio"]);
  // Twice is once.
  addressHome(store, home);
  assert.equal((await store.openContext("@other")).store.home, false);
  assert.deepEqual(asked, ["@studio", "@other"]);
  // No home, no change.
  const plain = { openContext: async () => ({ store: { home: false } }) };
  addressHome(plain, null);
  assert.equal((await plain.openContext("@context-lc")).store.home, false);
});
