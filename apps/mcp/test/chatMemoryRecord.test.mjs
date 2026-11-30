// The store's routing for a chat's state record (Tex's memory record, kept in the chat's own Durable Object):
// the state key is plumbing and only a chat has one, another chat's or a person's key is refused and never
// reaches the bucket, a person's store cannot reach a chat's state, and the control plane's door reaches it
// in that chat's object. The group turn's own reads and writes of the record are Tex's, tested with Tex.
import "./gatewayConnected.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { serveTexStore, texBucket } from "../src/texStore/wire.js";
import { R2Store } from "../src/store/r2.js";
import { storeForBinding } from "../src/store/factory.js";
import { TexStoreUnavailable, splitTexKey, texStateKeyFor } from "../src/store/texRouting.js";
import { isIdKey, isPlumbing, isTexKey, isTexStateKey } from "../src/privacy/engine.js";
import { handleTexStoreDoor } from "../src/texStore/door.js";
import { CHAT_MEMORY_NAME } from "../src/tools/texChatRecord.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const KEY = "a".repeat(64);
const OTHER = "d".repeat(64);
const STATE = `tex/chat:${KEY}/state/${CHAT_MEMORY_NAME}.json`;

const record = (text) => JSON.stringify({ version: 1, turns: [{ role: "user", text }, { role: "assistant", text: "Noted." }] });

/** A bucket and per-owner objects; the store a group turn's session would be built with for `chats`. */
function world({ chats = [KEY], reachable = true } = {}) {
  const bucketObjects = texObjects(durableSql());
  const bucket = texBucket({ fetch: (request) => serveTexStore(bucketObjects, request) });
  const objects = new Map();
  const texStore = (owner) => {
    if (!reachable) return null;
    if (!objects.has(owner)) objects.set(owner, texObjects(durableSql()));
    const held = objects.get(owner);
    return new R2Store(texBucket({ fetch: (request) => serveTexStore(held, request) }));
  };
  const env = { NATIVE_BINDINGS: "BUCKET", BUCKET: bucket };
  const binding = { provider: "r2-binding", bindingName: "BUCKET", workspaceId: "w1", conditionalWrite: true, conditionalCreate: true };
  const store = storeForBinding(binding, env, { texStore, texChats: chats });
  const bucketKeys = () => bucketObjects.list({}).objects.map((object) => object.key);
  const objectKeys = (owner) => (objects.get(owner)?.list({}).objects ?? []).map((object) => object.key);
  return { store, bucketObjects, objects, bucketKeys, objectKeys };
}

test("a chat's state key is plumbing, never an id key, and only a chat has one", () => {
  assert.equal(isTexStateKey(STATE), true);
  assert.equal(isPlumbing(STATE), true, "no listing, search or tree sweep shows it");
  assert.equal(isIdKey(STATE), false, "no row ever names it");
  assert.equal(isTexKey(STATE), false);
  assert.equal(isTexStateKey(`tex/person:w1/state/${CHAT_MEMORY_NAME}.json`), false);
  assert.equal(isTexStateKey(`tex/chat:${KEY}/state/memory.json`), false);
  assert.equal(isTexStateKey(`tex/chat:${KEY}/state/${CHAT_MEMORY_NAME}.md`), false);
  assert.deepEqual(splitTexKey(STATE), { owner: `chat:${KEY}`, key: `state/${CHAT_MEMORY_NAME}.json` });
  assert.equal(texStateKeyFor(KEY, CHAT_MEMORY_NAME), STATE);
  assert.throws(() => texStateKeyFor(KEY, "memory"));
  assert.throws(() => texStateKeyFor("a/b", CHAT_MEMORY_NAME));
});

test("another chat's, a person's or a misshapen state key is refused, never sent to the bucket", { skip }, async () => {
  const { store, bucketKeys, objectKeys } = world();
  for (const key of [
    `tex/chat:${OTHER}/state/${CHAT_MEMORY_NAME}.json`,
    `tex/person:w1/state/${CHAT_MEMORY_NAME}.json`,
    `tex/chat:${KEY}/state/memory.json`,
    `tex/chat:${KEY}/state/x/${CHAT_MEMORY_NAME}.json`,
  ]) {
    await assert.rejects(store.put(key, "{}"), TexStoreUnavailable, key);
    await assert.rejects(store.get(key), TexStoreUnavailable, key);
  }
  assert.deepEqual(bucketKeys(), []);
  await store.put(STATE, "{}");
  assert.equal(await (await store.get(STATE)).text(), "{}");
  assert.deepEqual(objectKeys(`chat:${KEY}`), [`state/${CHAT_MEMORY_NAME}.json`], "kept in the chat's own object");
  assert.deepEqual(bucketKeys(), []);
});

test("a person's store, built for no chat, cannot reach a chat's state", { skip }, async () => {
  const { store } = world({ chats: [] });
  await assert.rejects(store.get(STATE), TexStoreUnavailable);
});

test("the control plane's door reaches a chat's state in that chat's object, as it does a note", { skip }, async () => {
  const objects = texObjects(durableSql());
  const named = [];
  const env = {
    GATEWAY_SECRET: "fake-gateway-secret",
    TEX_STORE: {
      idFromName: (name) => (named.push(name), name),
      get: () => ({ fetch: (request) => serveTexStore(objects, request) }),
    },
  };
  const controlPlane = { openTexStoreTicket: async () => ({ workspaceId: "w1", owners: [`chat:${KEY}`] }) };
  const call = (op, body) =>
    handleTexStoreDoor(
      new Request("https://gateway.test/internal/tex-store", {
        method: "POST",
        headers: {
          authorization: "Bearer fake-gateway-secret",
          "x-tex-ticket": "fake-ticket",
          "x-tex-owner": `chat:${KEY}`,
          "x-tex-call": encodeURIComponent(JSON.stringify({ op, key: `state/${CHAT_MEMORY_NAME}.json`, options: {} })),
        },
        body,
      }),
      env,
      { controlPlane },
    );
  assert.equal((await call("put", record("@ada: hi"))).status, 200);
  assert.equal(await (await call("get")).text(), record("@ada: hi"));
  assert.deepEqual(named, [`enam:chat:${KEY}`, `enam:chat:${KEY}`], "the chat's store placed in eastern North America (`texStore/move.js`)");
});
