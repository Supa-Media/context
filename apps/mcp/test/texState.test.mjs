/**
 * `tex_state` (`src/tools/texState.js`): Tex's plumbing records under `.context/agent/` (a steered text, a turn's
 * running, cancel and go marks, the nudges' records) are read and written by Context through the Tex service's door
 * (`callTexAction`), never by Tex calling the store. These call that door as Tex's state client does, and prove: only
 * the allow-listed keys are reachable, per operation, and a refused one never touches the store; no argument names
 * another workspace or context; a model's call never reaches the action; and a store failure is not answered as a
 * record.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-28):
 *
 * 1. `stateKeyAllowed` returning true for every key: "a key outside the allow-list is refused and the store is never
 *    touched" fails.
 * 2. Dropping the `STEER_FOLDER` check on list: "only one turn's steer folder can be listed" fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { stateKeyAllowed } from "../src/tools/texState.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

/** The keys Tex's plumbing uses, as the texting Worker names them (`steer.js`, `nudges.js`, `memoryNudge.js`). */
const STEER_PREFIX = ".context/agent/steer/";
const RUNNING_PREFIX = ".context/agent/running/";
const CANCEL_PREFIX = ".context/agent/cancel/";
const NUDGES_PATH = ".context/agent/nudges.json";
const NUDGE_MARKER = ".context/agent/memory-nudge.json";

const TURN = "turn_abcdef12";
const session = (userId = "user_a", workspaceId = "ws_1") => ({
  scope: "private",
  scopes: ["context:read", "context:write", "context:private"],
  workspaceId,
  actorUserId: userId,
  actorClientId: "context_texts",
  workspaceKind: "personal",
  role: "owner",
});

/** A memory store that counts every call it is made. */
function countedStore() {
  const raw = createMemoryStore({ conditionalCreate: true });
  const calls = [];
  const store = { capabilities: raw.capabilities };
  for (const name of ["get", "put", "delete", "list"]) {
    store[name] = (...args) => {
      calls.push([name, args[0]]);
      return raw[name](...args);
    };
  }
  store._dump = raw._dump;
  return { store, calls };
}

/** One `tex_state` call as Tex's state client makes it, as the session stands for. */
const action = (store, args, who = session()) => callTexAction({ name: "tex_state", arguments: args }, store, who);
/** The answer's structured data, or a throw where the door refused. */
async function stateValue(store, args, who = session()) {
  const result = await action(store, args, who);
  if (result?.isError === true || result?.structuredContent === undefined) throw new Error(String(result?.content?.[0]?.text ?? "tex_state failed"));
  return result.structuredContent;
}

test("the keys round-trip through the action exactly as the store holds them", async () => {
  const { store } = countedStore();
  const who = session();
  const running = `${RUNNING_PREFIX}${TURN}.json`;
  assert.deepEqual(await stateValue(store, { op: "get", key: running }, who), { found: false, text: null });
  assert.deepEqual(await stateValue(store, { op: "put", key: running, value: JSON.stringify({ user: "user_a", wrote: false }) }, who), { done: true });
  assert.deepEqual(await stateValue(store, { op: "get", key: running }, who), { found: true, text: JSON.stringify({ user: "user_a", wrote: false }) });
  assert.equal(store._dump().get(running).text, JSON.stringify({ user: "user_a", wrote: false }));
  const steered = `${STEER_PREFIX}${TURN}/1700000000000-evt_1.json`;
  await stateValue(store, { op: "put", key: steered, value: "{}" }, who);
  assert.deepEqual((await stateValue(store, { op: "list", prefix: `${STEER_PREFIX}${TURN}/`, limit: 40 }, who)).keys, [steered]);
  await stateValue(store, { op: "delete", key: steered }, who);
  assert.deepEqual((await stateValue(store, { op: "list", prefix: `${STEER_PREFIX}${TURN}/`, limit: 40 }, who)).keys, []);
  await stateValue(store, { op: "put", key: NUDGES_PATH, value: "n", ifVersion: null }, who);
  await stateValue(store, { op: "put", key: NUDGE_MARKER, value: "m" }, who);
  assert.deepEqual(await stateValue(store, { op: "get", key: NUDGES_PATH }, who), { found: true, text: "n" });
  assert.deepEqual(await stateValue(store, { op: "get", key: NUDGE_MARKER }, who), { found: true, text: "m" });
});

test("a key outside the allow-list is refused and the store is never touched", async () => {
  const { store, calls } = countedStore();
  const refused = [
    ["get", "notes/n1.md"],
    ["get", ".context/agent/events/0000000000001-abc.json"],
    ["get", ".context/agent/turns/turn_abcdef12.json"],
    ["get", ".context/approvals/x.json"],
    ["put", `${STEER_PREFIX}../../../notes/n1.md`],
    ["put", `${STEER_PREFIX}${TURN}/../../running/${TURN}.json`],
    ["put", `${RUNNING_PREFIX}short.json`],
    ["put", `${RUNNING_PREFIX}${TURN}/x.json`],
    ["put", `${CANCEL_PREFIX}${TURN}.md`],
    ["delete", NUDGES_PATH],
    ["delete", NUDGE_MARKER],
    ["delete", "notes/n1.md"],
    ["get", ""],
    ["get", null],
  ];
  for (const [op, key] of refused) {
    assert.equal(stateKeyAllowed(op, key), false, `${op} ${key}`);
    const result = await action(store, { op, key, value: "x" });
    assert.equal(result.isError, true, `${op} ${key}`);
  }
  for (const op of ["copy", "move", undefined]) assert.equal((await action(store, { op, key: NUDGES_PATH })).isError, true);
  assert.deepEqual(calls, []);
});

test("only one turn's steer folder can be listed, and a bounded page of it", async () => {
  const { store, calls } = countedStore();
  for (const prefix of ["", ".context/", ".context/agent/", STEER_PREFIX, `${STEER_PREFIX}short/`, `${STEER_PREFIX}${TURN}`, `${RUNNING_PREFIX}`, "notes/"]) {
    assert.equal((await action(store, { op: "list", prefix, limit: 10 })).isError, true, prefix);
  }
  for (const limit of [0, 101, 1.5, "10", undefined]) {
    assert.equal((await action(store, { op: "list", prefix: `${STEER_PREFIX}${TURN}/`, limit })).isError, true, String(limit));
  }
  assert.deepEqual(calls, []);
  assert.equal((await action(store, { op: "list", prefix: `${STEER_PREFIX}${TURN}/`, limit: 100 })).isError, undefined);
});

test("no argument names another workspace or context: it is refused, and every write lands in the session's own store", async () => {
  const mine = countedStore();
  const theirs = countedStore();
  await theirs.store.put(NUDGES_PATH, "theirs");
  for (const extra of [{ context: "@band" }, { workspace: "ws_2" }, { workspaceId: "ws_2" }, { store: "ws_2" }]) {
    assert.equal((await action(mine.store, { op: "get", key: NUDGES_PATH, ...extra })).isError, true, JSON.stringify(extra));
  }
  // Another person's session handed the same store still reaches only that store: the store is the session's own.
  await stateValue(mine.store, { op: "put", key: NUDGES_PATH, value: "mine", ifVersion: null }, session("user_b", "ws_2"));
  assert.deepEqual(await stateValue(mine.store, { op: "get", key: NUDGES_PATH }), { found: true, text: "mine" });
  assert.equal(theirs.store._dump().get(NUDGES_PATH).text, "theirs");
  assert.equal(mine.calls.filter(([name]) => name === "get").length, 1);
});

test("a model's call, Tex's included, is told there is no such tool", async () => {
  const store = withPrivacyAuthority(withServedTree(createMemoryStore()), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  store.actor = { workspaceId: "ws_1", userId: "user_a", clientId: "context_texts", workspaceKind: "personal", role: "owner" };
  store.contexts = [{ current: true, kind: "personal" }];
  for (const args of [{ op: "get", key: NUDGES_PATH }, { op: "put", key: NUDGES_PATH, value: "x" }]) {
    const result = await callToolForSession({ name: "tex_state", arguments: args }, store, session());
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /unknown tool/);
  }
  assert.equal(await store.get(NUDGES_PATH), null);
});

test("a store failure is an error answer, never a record read as empty", async () => {
  const broken = { get: async () => { throw new Error("store down"); }, put: async () => { throw new Error("store down"); }, delete: async () => {}, list: async () => ({ objects: [] }) };
  const failed = await action(broken, { op: "get", key: NUDGES_PATH }).catch((error) => ({ thrown: error }));
  assert.ok(failed.thrown || failed.isError === true, "a read that cannot reach the store is not an empty record");
  const written = await action(broken, { op: "put", key: NUDGES_PATH, value: "x" }).catch((error) => ({ thrown: error }));
  assert.ok(written.thrown || written.isError === true, "a write that cannot reach the store is not done");
});
