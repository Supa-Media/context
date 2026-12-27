/**
 * `vault_type` `do: "saved_card_sites"` (`src/vault/cardSites.js`): the hosts a person's own saved cards can fill, for
 * Tex's job gate (tex#1406). Proves: a person's one-to-one chat gets the hosts of its cards, lower-cased and bare, with
 * no card field and no login; a card with no site list adds nothing; a login's sites are not listed; a group grant gets
 * an empty list; and a model's call is still told there is no such tool.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction } from "../src/tools/session.js";
import { newEntryId, writeEntry } from "../src/vault/entries.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };

async function store({ clientId = "context_texts", userId = "user_a", texChatId = null } = {}) {
  const raw = createMemoryStore();
  const base = { people: [userId], createdBy: userId, createdAt: 1, updatedAt: 1 };
  await writeEntry(raw, KEYS, "ws_1", {
    id: newEntryId(),
    meta: { ...base, type: "card", name: "Visa ending 4242", sites: ["https://Www.Shop.example/checkout", "bank.example"], card: { last4: "4242" }, fields: [] },
    secret: { number: "4242424242424242" },
  });
  await writeEntry(raw, KEYS, "ws_1", {
    id: newEntryId(),
    meta: { ...base, type: "card", name: "Card with no site list", sites: [], fields: [] },
    secret: { number: "5555555555554444" },
  });
  await writeEntry(raw, KEYS, "ws_1", {
    id: newEntryId(),
    meta: { ...base, type: "login", name: "Netflix", sites: ["netflix.com"] },
    secret: { username: "nora@example.test", password: "hunter2-correct-horse" },
  });
  const s = withPrivacyAuthority(withServedTree(raw), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  Object.defineProperty(s, "encryptionKey", { value: KEYS, enumerable: false });
  s.actor = { workspaceId: "ws_1", userId, clientId, workspaceKind: "personal", role: "owner" };
  s.contexts = [{ current: true, kind: "personal" }];
  s.env = { GATEWAY_SECRET: "test-gateway-secret" };
  const session = { scope: "private", scopes: ["context:read", "context:write", "context:private"], workspaceId: "ws_1", actorUserId: userId, actorClientId: clientId, role: "owner", ...(texChatId ? { texChatId } : {}) };
  return { tools: (name, args) => callTexAction({ name, arguments: args }, s, session) };
}

test("a person's own chat gets the hosts of its cards only: bare, lower-cased, no card field, no login's site", async () => {
  const { tools } = await store();
  const result = await tools("vault_type", { do: "saved_card_sites" });
  assert.notEqual(result.isError, true, JSON.stringify(result));
  assert.deepEqual(JSON.parse(result.content[0].text), { sites: ["bank.example", "shop.example"] });
  assert.doesNotMatch(result.content[0].text, /4242|Visa|hunter2|netflix|nora/);
});

test("a group grant gets an empty list, not the person's cards", async () => {
  const { tools } = await store({ clientId: "context_texts_group" });
  const result = await tools("vault_type", { do: "saved_card_sites" });
  assert.deepEqual(JSON.parse(result.content[0].text), { sites: [] });
});

test("a group chat's grant under the ordinary texts client gets no list either", async () => {
  const { tools } = await store({ texChatId: "a".repeat(64) });
  const result = await tools("vault_type", { do: "saved_card_sites" });
  assert.deepEqual(JSON.parse(result.content[0].text), { sites: [] });
});

test("a model's call is still told there is no such tool", async () => {
  const { tools } = await store({ clientId: "context_mcp_model" });
  const result = await tools("vault_type", { do: "saved_card_sites" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /unknown tool: vault_type/);
});
