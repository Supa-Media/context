/**
 * A group chat's browser and its sealed sign-ins are its own chat's (`vaultType.js`, `grantChat.js`): the chat Context
 * holds for the grant, never the two hashes a call names. Until 2026-11-29 `vault_type` read `args.group`, so a group
 * chat's grant that knew (or worked out, from who is in it) another chat's key and people hash could load that chat's
 * saved sign-ins from the jar, or have a saved login typed into that chat's browser. These are the attacks: chat A's
 * grant passing chat B's real hashes loads none of B's jar and types nothing into B's browser; its own chat's jar and
 * browser still work; and a chat with no people kept has no jar at all.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `toolVaultType` taking the group from `args.group` again, where one is given: all three checks fail.
 * 2. `grantChatOf` making a chat with no people kept up (any members hash): "a group chat's grant gets its own chat's
 *    tag" in `texWorkerSeals.test.mjs` fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction } from "../src/tools/session.js";
import { groupBrowserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";
import { newEntryId, writeEntry } from "../src/vault/entries.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const SECRET = "test-gateway-secret";
const CHAT_A = "a".repeat(64);
const PEOPLE_A = "b".repeat(64);
const CHAT_B = "c".repeat(64);
const PEOPLE_B = "d".repeat(64);
const NEW_CHAT = "e".repeat(64);
const PEOPLE = new Map([[CHAT_A, PEOPLE_A], [CHAT_B, PEOPLE_B]]);

/** One shared workspace both chats run on, a login in its vault, and a screenshot Worker that records every post. */
async function sharedWorkspace() {
  const raw = createMemoryStore();
  const id = newEntryId();
  await writeEntry(raw, KEYS, "ws_team", {
    id,
    meta: { name: "Netflix", sites: ["netflix.com"], people: [], createdBy: "user_a", createdAt: 1, updatedAt: 1 },
    secret: { username: "team@example.test", password: "team-password-1" },
  });
  const store = withPrivacyAuthority(withServedTree(raw), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.actor = { workspaceId: "ws_team", userId: "user_a", clientId: "context_texts_group", workspaceKind: "shared", role: "owner" };
  store.contexts = [{ current: true, kind: "shared" }];
  const posted = [];
  const SITE_SHOTS = { fetch: async (_url, init) => (posted.push(JSON.parse(init.body)), Response.json({ session: "bb-1", ran: [], page: { url: "https://www.netflix.com", title: "", text: "", elements: [] } })) };
  // The chats' own inboxes (`TEXTING.pageJobs`): each chat's people hash, as its last turn used it.
  const TEXTING = { pageJobs: async ({ chat }) => ({ now: Date.now(), jobs: [], ...(PEOPLE.has(chat?.groupKey) ? { people: PEOPLE.get(chat.groupKey) } : {}) }) };
  store.env = { SITE_SHOTS, TEXTING, GATEWAY_SECRET: SECRET };
  const sessionOf = (texChatId) => ({ scope: "team", scopes: ["context:read", "context:write"], workspaceId: "ws_team", actorUserId: "user_a", actorClientId: "context_texts_group", role: "owner", texChatId });
  const as = (texChatId) => (args) => callTexAction({ name: "vault_type", arguments: args }, store, sessionOf(texChatId));
  return { id, posted, a: as(CHAT_A), b: as(CHAT_B), fresh: as(NEW_CHAT) };
}

const jarOf = (result) => JSON.parse(result.content[0].text).jar;
const KEPT_B = { cookies: [{ name: "sid", value: "chat-b-session", domain: "netflix.com" }], storage: {} };

test("a chat's grant naming another chat's hashes loads none of its jar, and its own still works", async () => {
  const { a, b } = await sharedWorkspace();
  assert.notEqual((await b({ do: "jar_save", jar: KEPT_B })).isError, true);
  assert.deepEqual(jarOf(await b({ do: "jar_load" })).cookies, KEPT_B.cookies, "chat B's own grant reads its jar");
  for (const group of [{ key: CHAT_B, members: PEOPLE_B }, { key: CHAT_A, members: PEOPLE_B }, undefined]) {
    const loaded = await a({ do: "jar_load", ...(group ? { group } : {}) });
    assert.equal(JSON.stringify(loaded).includes("chat-b-session"), false, JSON.stringify(group));
    assert.equal(jarOf(loaded), null);
  }
  // Chat A's grant saving while naming chat B's hashes writes A's own jar, never over B's.
  await a({ do: "jar_save", jar: { cookies: [{ name: "sid", value: "chat-a-session", domain: "netflix.com" }], storage: {} }, group: { key: CHAT_B, members: PEOPLE_B } });
  assert.deepEqual(jarOf(await b({ do: "jar_load" })).cookies, KEPT_B.cookies, "B's jar is untouched");
  assert.equal(jarOf(await a({ do: "jar_load" })).cookies[0].value, "chat-a-session");
});

test("a chat's grant naming another chat's hashes types nothing into its browser", async () => {
  const { id, posted, a } = await sharedWorkspace();
  const chatB = await groupBrowserOwner({ GATEWAY_SECRET: SECRET }, { key: CHAT_B, members: PEOPLE_B });
  const refused = await a({ do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: { origin: "https://www.netflix.com", provider: "browserbase", owner: chatB, holder: "h1" }, group: { key: CHAT_B, members: PEOPLE_B } });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /their own browser/);
  assert.equal(posted.length, 0, "nothing reached the browser");
  // Its own chat's browser passes the ownership check (whatever the vault then says of the login).
  const chatA = await groupBrowserOwner({ GATEWAY_SECRET: SECRET }, { key: CHAT_A, members: PEOPLE_A });
  const own = await a({ do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: { origin: "https://www.netflix.com", provider: "browserbase", owner: chatA, holder: "h1" } });
  assert.doesNotMatch(own.content?.[0]?.text ?? "", /their own browser/);
});

test("a chat with no people kept has no jar and no browser of its own, and never one it names", async () => {
  const { id, posted, b, fresh } = await sharedWorkspace();
  await b({ do: "jar_save", jar: KEPT_B });
  assert.equal(jarOf(await fresh({ do: "jar_load", group: { key: CHAT_B, members: PEOPLE_B } })), null);
  const chatB = await groupBrowserOwner({ GATEWAY_SECRET: SECRET }, { key: CHAT_B, members: PEOPLE_B });
  const refused = await fresh({ do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: { origin: "https://www.netflix.com", provider: "browserbase", owner: chatB, holder: "h1" }, group: { key: CHAT_B, members: PEOPLE_B } });
  assert.equal(refused.isError, true);
  assert.equal(posted.length, 0);
});
