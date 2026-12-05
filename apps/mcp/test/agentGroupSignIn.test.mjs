/**
 * A group chat's sign-ins, kept sealed in its shared workspace
 * (`src/vault/agent/browserJar.js`; the owner, 2026-10-24).
 *
 * The chat has its own sealed jar in the shared workspace, filed by the chat
 * and the exact set of people in it. It never opens a person's own jar, and a
 * person's turn never opens a chat's.
 *
 * Sabotage record (2026-10-24): dropping `members` from the jar's seal fails
 * "somebody added to the chat starts signed out"; letting a group open the
 * personal jar key fails "a group never opens a person's own jar".
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUP_JAR_PREFIX, JAR_KEY, browserJar } from "../src/vault/agent/browserJar.js";

const material = Buffer.from(new Uint8Array(32).fill(7)).toString("base64");
const KEYS = { current: "k1", keys: { k1: material } };
const GROUP = { key: "a".repeat(64), members: "b".repeat(64), from: "nora", chat: [] };
const SIGNED_IN = {
  cookies: [{ name: "sessionKey", value: "claude-s3cret", domain: ".claude.ai", path: "/", secure: true, httpOnly: true }],
  storage: {},
};

function memoryStore({ kind = "shared", workspaceId = "ws_shared" } = {}) {
  const objects = new Map();
  const store = {
    objects,
    async get(key) {
      return objects.has(key) ? { text: async () => objects.get(key) } : null;
    },
    async put(key, value) {
      objects.set(key, String(value));
    },
    actor: { workspaceId, userId: "user_a" },
    contexts: [{ current: true, kind, name: "supa" }],
  };
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  return store;
}

test("a group chat's sign-ins are sealed in its shared workspace, never at the person's jar", async () => {
  const store = memoryStore();
  await browserJar(store, { group: GROUP }).save(SIGNED_IN);
  const keys = [...store.objects.keys()];
  assert.equal(keys.length, 1);
  assert.ok(keys[0].startsWith(GROUP_JAR_PREFIX), keys[0]);
  assert.notEqual(keys[0], JAR_KEY);
  assert.equal(store.objects.get(keys[0]).includes("claude-s3cret"), false, "the bucket alone never yields the sign-in");
  assert.deepEqual(await browserJar(store, { group: GROUP }).load(), SIGNED_IN);
});

test("somebody added to the chat starts signed out, and another chat never opens it", async () => {
  const store = memoryStore();
  await browserJar(store, { group: GROUP }).save(SIGNED_IN);
  const [key] = store.objects.keys();
  const sealed = store.objects.get(key);
  for (const other of [{ ...GROUP, members: "c".repeat(64) }, { ...GROUP, key: "d".repeat(64) }]) {
    assert.equal(await browserJar(store, { group: other }).load(), null);
    // Even the sealed bytes copied to where that chat's jar would be do not open.
    const copy = memoryStore();
    await browserJar(copy, { group: other }).save({ cookies: [], storage: { "https://x.example": { t: "1" } } });
    const [otherKey] = copy.objects.keys();
    copy.objects.set(otherKey, sealed);
    assert.equal(await browserJar(copy, { group: other }).load(), null);
  }
});

test("a group never opens a person's own jar, and a person's turn never opens a chat's", async () => {
  const personal = memoryStore({ kind: "personal", workspaceId: "ws_shared" });
  await browserJar(personal).save(SIGNED_IN);
  // A group's jar is only ever a shared workspace's.
  assert.equal(browserJar(personal, { group: GROUP }), null);
  const shared = memoryStore();
  assert.equal(browserJar(shared), null);
  // The person's sealed jar copied to the chat's place does not open as the chat's.
  await browserJar(shared, { group: GROUP }).save({ cookies: [], storage: { "https://x.example": { t: "1" } } });
  const [chatKey] = shared.objects.keys();
  shared.objects.set(chatKey, personal.objects.get(JAR_KEY));
  assert.equal(await browserJar(shared, { group: GROUP }).load(), null);
  assert.equal(browserJar(shared, { group: { ...GROUP, members: "not-a-hash" } }), null);
});
