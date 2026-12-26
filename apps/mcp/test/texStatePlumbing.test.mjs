/**
 * `tex_state` (`src/tools/texState.js`), the rest of Tex's `.context/agent/` plumbing: the kept picture and photos,
 * kept files, the About me recheck's marker, a routine's runs, a review's mark, the old per-chat log and the old turn
 * records and marks it prunes. These prove, for each new key shape: it round-trips through the action; a key of a near
 * shape, a `.`/`..` segment or the wrong operation is refused before the store is touched; a list reaches only those
 * folders, answers only keys of their shapes, and carries `uploaded`, `truncated` and `cursor`; another store's records
 * are not reached; and a model's call never reaches the action.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-28):
 *
 * 1. `ROUTINE_RUNS` allowing a `..` segment (the `dotted` check removed from `stateKeyAllowed`): "a near shape, a
 *    dotted segment or the wrong operation is refused" fails.
 * 2. The list's `rule.keys.test(...)` filter removed: "a list answers only keys of its folder's shapes" fails.
 * 3. `maxValueOf` answering `MAX_VALUE` for every key: "a picture, a kept file or a conversation may be big"
 *    fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { routineRunsKey } from "../../../packages/shared/src/routines.cjs";
import { goesToObject } from "../../../packages/shared/src/texContract/texKeys.cjs";
import { DOWNLOADS_PREFIX } from "../../../packages/shared/src/texContract/downloads.cjs";
import { stateFolderAllowed, stateKeyAllowed } from "../src/tools/texState.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

// The keys Tex's plumbing keeps, as its call sites name them (the values Tex's modules hold).
const KEPT_PICTURE_PATH = ".context/agent/conversations/texts-picture.json"; // `pictureMaker.js`
const KEPT_PHOTOS_PATH = ".context/agent/conversations/texts-photos.json"; // `pictureMaker.js`
const RECHECK_MARKER = ".context/agent/about-recheck.json"; // `aboutRecheck.js`
const VOICE_PROFILE = ".context/agent/voice-profile.json"; // Tex `voiceProfile.js` (SUPA-223)
const REVIEW_MARK_PREFIX = ".context/agent/reviews/"; // `selfReview.js`
const LOG_PREFIX = ".context/agent/log/"; // `logNames.js`
const TURNS_PREFIX = ".context/agent/turns/"; // `loggedTurn.js`
const CANCEL_PREFIX = ".context/agent/cancel/"; // `steer.js`
const RUNNING_PREFIX = ".context/agent/running/"; // `steer.js`

const HEX = "a".repeat(64);
const DOWNLOAD = `${DOWNLOADS_PREFIX}1795000000000-l-${"b".repeat(32)}.json`;
const LOG_KEY = `${LOG_PREFIX}${HEX}/1795000000000-0001.json`;
const CONVERSATION = `.context/agent/helpers/${HEX}.json`; // Tex `nodeRun/conversations.js` (SUPA-367)
const session = (userId = "user_a", workspaceId = "ws_1") => ({
  scope: "private",
  scopes: ["context:read", "context:write", "context:private"],
  workspaceId,
  actorUserId: userId,
  actorClientId: "context_texts",
  workspaceKind: "personal",
  role: "owner",
});

/** A memory store that counts every call it is made, and dates every object it lists. */
function countedStore({ uploaded = () => new Date("2026-11-01T00:00:00Z"), page = null } = {}) {
  const raw = createMemoryStore();
  const calls = [];
  const store = {
    get: (key) => (calls.push(["get", key]), raw.get(key)),
    put: (key, value) => (calls.push(["put", key]), raw.put(key, value)),
    delete: (key) => (calls.push(["delete", key]), raw.delete(key)),
    list: async (options) => {
      calls.push(["list", options]);
      if (page) return page(options);
      const listed = await raw.list(options);
      return { ...listed, objects: listed.objects.map((object) => ({ ...object, uploaded: uploaded(object.key) })) };
    },
    _dump: raw._dump,
  };
  return { store, calls };
}

/** One `tex_state` call as Tex's state client makes it, as the session stands for. */
const action = (store, args, who = session()) => callTexAction({ name: "tex_state", arguments: args }, store, who);

test("each new key shape round-trips through the action", async () => {
  const { store } = countedStore();
  const who = session();
  const keys = [
    KEPT_PICTURE_PATH,
    KEPT_PHOTOS_PATH,
    RECHECK_MARKER,
    VOICE_PROFILE,
    DOWNLOAD,
    CONVERSATION,
    routineRunsKey("routines/daily/standup.md"),
    routineRunsKey("tex/routines/weekly/Plan the week.md"),
    `${REVIEW_MARK_PREFIX}texts.json`,
    `${REVIEW_MARK_PREFIX}group-${HEX}.json`,
  ];
  for (const key of keys) {
    assert.deepEqual((await action(store, { op: "get", key }, who)).structuredContent, { found: false, text: null }, key);
    assert.deepEqual((await action(store, { op: "put", key, value: `v:${key}` }, who)).structuredContent, { done: true }, key);
    assert.deepEqual((await action(store, { op: "get", key }, who)).structuredContent, { found: true, text: `v:${key}` }, key);
    assert.equal(store._dump().get(key).text, `v:${key}`, key);
  }
  assert.equal(routineRunsKey("tex/routines/weekly/Plan the week.md"), ".context/agent/tex/routines/weekly/Plan the week.json");
  await store.put(LOG_KEY, "{}");
  assert.deepEqual((await action(store, { op: "get", key: LOG_KEY }, who)).structuredContent, { found: true, text: "{}" }, "the old log is read");
});

test("a near shape, a dotted segment or the wrong operation is refused, and the store is never touched", async () => {
  const { store, calls } = countedStore();
  const refused = [
    ["get", ".context/agent/conversations/texts.json"],
    ["put", ".context/agent/history/texts.json"],
    ["delete", ".context/agent/history/texts.json"],
    ["get", ".context/agent/history/other.json"],
    ["get", ".context/agent/conversations/texts-picture.json.bak"],
    ["get", `${DOWNLOADS_PREFIX}1795000000000-x-${"b".repeat(32)}.json`],
    ["get", `${DOWNLOADS_PREFIX}../vault/x.json`],
    ["put", `${DOWNLOADS_PREFIX}nested/1795000000000-l-${"b".repeat(32)}.json`],
    ["get", ".context/agent/routines/../vault/x.json"],
    ["put", ".context/agent/routines/./x.json"],
    ["put", ".context/agent/routines/a/../../steer/turn_abcdef12/x.json"],
    ["put", ".context/agent/routines/x.md"],
    ["put", ".context/agent/routines/a\u0000b.json"],
    ["put", ".context/agent/routinesx/a.json"],
    ["put", ".context/agent/tex/routinesx/a.json"],
    ["put", ".context/agent/routines/.json"],
    ["get", `${REVIEW_MARK_PREFIX}group-${"A".repeat(64)}.json`],
    ["get", `${REVIEW_MARK_PREFIX}others.json`],
    ["delete", LOG_KEY],
    ["put", `${LOG_PREFIX}${HEX}/a/b.json`],
    ["put", `${LOG_PREFIX}x.json`],
    ["get", `${LOG_PREFIX}${"g".repeat(64)}/x.json`],
    ["get", `${LOG_PREFIX}${HEX}/a/b.json`],
    ["get", `${TURNS_PREFIX}turn_abcdef12.json`],
    ["put", `${TURNS_PREFIX}turn_abcdef12.json`],
    ["delete", KEPT_PICTURE_PATH],
    ["delete", KEPT_PHOTOS_PATH],
    ["delete", RECHECK_MARKER],
    ["delete", VOICE_PROFILE],
    ["delete", routineRunsKey("routines/daily/standup.md")],
    ["delete", `${REVIEW_MARK_PREFIX}texts.json`],
    ["delete", `${DOWNLOADS_PREFIX}a/b.json`],
    ["delete", `${DOWNLOADS_PREFIX}..`],
    ["get", `.context/agent/helpers/${"g".repeat(64)}.json`],
    ["put", `.context/agent/helpers/${HEX.slice(1)}.json`],
    ["put", `.context/agent/helpers/x/${HEX}.json`],
    ["delete", ".context/agent/helpers/../vault/x.json"],
    ["get", ".context/vault/entry.json"],
    ["get", "notes/n1.md"],
  ];
  for (const [op, key] of refused) {
    assert.equal(stateKeyAllowed(op, key), false, `${op} ${key}`);
    assert.equal((await action(store, { op, key, value: "x" })).isError, true, `${op} ${key}`);
  }
  assert.deepEqual(calls, []);
  // What each new shape may do, and nothing more.
  assert.equal(stateKeyAllowed("delete", DOWNLOAD), true, "the sweep deletes a kept file");
  assert.equal(stateKeyAllowed("delete", `${TURNS_PREFIX}turn_abcdef12.json`), true, "the prune deletes an old turn record");
  assert.equal(stateKeyAllowed("delete", CONVERSATION), true, "a week on, a conversation is deleted");
  assert.equal(stateKeyAllowed("get", LOG_KEY), true);
  assert.equal(stateKeyAllowed("put", LOG_KEY), true, "a chat with no ledger keeps its events in the old log");
  assert.equal(stateKeyAllowed("get", ".context/agent/history/texts.json"), true, "the backfill reads the old history record");
});

test("a list reaches only Tex's plumbing folders, each as its call site lists it", async () => {
  const { store, calls } = countedStore();
  const folders = ["", ".context/", ".context/agent/", `${LOG_PREFIX}${HEX}`, `${LOG_PREFIX}${HEX}/x/`, `${DOWNLOADS_PREFIX}x/`, ".context/agent/routines/", ".context/agent/reviews/", ".context/agent/helpers/", ".context/agent/conversations/", ".context/agent/history/", ".context/vault/", "notes/", `${LOG_PREFIX}../`];
  for (const prefix of folders) {
    assert.equal(stateFolderAllowed(prefix), false, prefix);
    assert.equal((await action(store, { op: "list", prefix })).isError, true, prefix);
  }
  for (const prefix of [DOWNLOADS_PREFIX, `${LOG_PREFIX}${HEX}/`, RUNNING_PREFIX, CANCEL_PREFIX, TURNS_PREFIX]) {
    assert.equal((await action(store, { op: "list", prefix, limit: 10 })).isError, true, `${prefix} takes no limit`);
    for (const cursor of ["", 5, "c".repeat(4097), {}]) assert.equal((await action(store, { op: "list", prefix, cursor })).isError, true, `${prefix} cursor ${JSON.stringify(cursor)}`);
  }
  assert.deepEqual(calls, []);
  assert.equal((await action(store, { op: "list", prefix: DOWNLOADS_PREFIX, cursor: "next" })).isError, undefined);
  assert.deepEqual(calls, [["list", { prefix: DOWNLOADS_PREFIX, cursor: "next" }]], "a cursor is passed on, and no limit");
});

test("a list answers only keys of its folder's shapes, with when each was stored and the page's cursor", async () => {
  const at = new Date("2026-11-02T03:04:05.000Z");
  const page = ({ prefix }) => ({
    truncated: true,
    cursor: "page-2",
    objects: [
      { key: `${prefix}turn_abcdef12.json`, uploaded: at },
      { key: `${prefix}turn_abcdef12/inner.json`, uploaded: at },
      { key: `${prefix}short.json`, uploaded: at },
      { key: ".context/agent/nudges.json", uploaded: at },
      { key: `${prefix}turn_zzzzzzzz.json` },
    ],
  });
  const { store } = countedStore({ page });
  const answer = (await action(store, { op: "list", prefix: RUNNING_PREFIX })).structuredContent;
  assert.deepEqual(answer, {
    keys: [`${RUNNING_PREFIX}turn_abcdef12.json`, `${RUNNING_PREFIX}turn_zzzzzzzz.json`],
    objects: [{ key: `${RUNNING_PREFIX}turn_abcdef12.json`, uploaded: at.toISOString() }, { key: `${RUNNING_PREFIX}turn_zzzzzzzz.json` }],
    truncated: true,
    cursor: "page-2",
  });
  const logged = (await action(store, { op: "list", prefix: `${LOG_PREFIX}${HEX}/` })).structuredContent;
  assert.deepEqual(logged.keys, [`${LOG_PREFIX}${HEX}/turn_abcdef12.json`, `${LOG_PREFIX}${HEX}/short.json`, `${LOG_PREFIX}${HEX}/turn_zzzzzzzz.json`]);
});

test("the old log and the history record are reached by their own keys, and nothing beside them", async () => {
  const raw = createMemoryStore();
  await raw.put(".context/agent/history/texts.json", JSON.stringify({ turns: [] }));
  await raw.put(".context/agent/vault/x.json", "secret");
  await raw.put(`${LOG_PREFIX}${HEX}/1795000000000-000001.json`, "{}");
  // A chat with no ledger keeps its events in the old log: one put of an event key.
  const event = `${LOG_PREFIX}${HEX}/1795000000001-000001.json`;
  assert.deepEqual((await action(raw, { op: "put", key: event, value: "{}" })).structuredContent, { done: true });
  assert.notEqual(await raw.get(event), null);
  // The backfill: the whole log listed, answering only event keys, and the history record read.
  const listed = (await action(raw, { op: "list", prefix: LOG_PREFIX })).structuredContent.keys;
  assert.equal(listed.length, 2);
  assert.ok(listed.every((key) => key.startsWith(LOG_PREFIX)), "only the log's own keys");
  assert.equal((await action(raw, { op: "get", key: ".context/agent/history/texts.json" })).structuredContent.found, true);
  // Another workspace's door answers its own store, which holds none of these.
  const other = createMemoryStore();
  assert.deepEqual((await action(other, { op: "list", prefix: LOG_PREFIX }, session("user_b", "ws_2"))).structuredContent.keys, []);
  assert.equal((await action(other, { op: "get", key: ".context/agent/history/texts.json" }, session("user_b", "ws_2"))).structuredContent.found, false);
  // Beside them nothing new: the vault is still refused.
  assert.equal((await action(raw, { op: "get", key: ".context/agent/vault/x.json" })).isError, true);
});

test("a picture, a kept file or a conversation may be big; any other record may not", async () => {
  const { store } = countedStore();
  const big = "x".repeat(2 * 1024 * 1024);
  for (const key of [KEPT_PICTURE_PATH, KEPT_PHOTOS_PATH, DOWNLOAD, CONVERSATION]) assert.equal((await action(store, { op: "put", key, value: big })).isError, undefined, key);
  for (const key of [RECHECK_MARKER, routineRunsKey("routines/a.md"), `${REVIEW_MARK_PREFIX}texts.json`]) assert.equal((await action(store, { op: "put", key, value: big })).isError, true, key);
  assert.equal((await action(store, { op: "put", key: DOWNLOAD, value: "x".repeat(24 * 1024 * 1024 + 1) })).isError, true, "a runaway is refused");
  assert.equal((await action(store, { op: "put", key: DOWNLOAD, value: { data: "x" } })).isError, true, "only a string is put");
});

test("a helper's conversation is in the workspace's bucket, which is erased whole with the account", () => {
  // The erasure: `apps/convex/__tests__/account/managedErasure.test.ts`, "a helper's saved conversation is erased".
  assert.equal(goesToObject(CONVERSATION), false);
});

test("another store's records are not reached, and a model's call never reaches the action", async () => {
  const mine = countedStore();
  const theirs = countedStore();
  await action(theirs.store, { op: "put", key: DOWNLOAD, value: JSON.stringify({ name: "invoice.pdf", type: "application/pdf", data: "JVBERi0=" }) }, session("user_b", "ws_2"));
  assert.deepEqual((await action(mine.store, { op: "get", key: DOWNLOAD })).structuredContent, { found: false, text: null }, "an id from another store finds nothing");
  assert.deepEqual((await action(mine.store, { op: "list", prefix: DOWNLOADS_PREFIX })).structuredContent.keys, []);
  for (const extra of [{ context: "@band" }, { workspaceId: "ws_2" }]) assert.equal((await action(mine.store, { op: "list", prefix: DOWNLOADS_PREFIX, ...extra })).isError, true);

  const store = withPrivacyAuthority(withServedTree(createMemoryStore()), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  store.actor = { workspaceId: "ws_1", userId: "user_a", clientId: "context_texts", workspaceKind: "personal", role: "owner" };
  store.contexts = [{ current: true, kind: "personal" }];
  for (const args of [{ op: "get", key: DOWNLOAD }, { op: "list", prefix: DOWNLOADS_PREFIX }, { op: "put", key: KEPT_PICTURE_PATH, value: "x" }]) {
    const result = await callToolForSession({ name: "tex_state", arguments: args }, store, session());
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /unknown tool/);
  }
});

test("the prune's deletes of old turn records and marks go through the action, and a record that is not one is refused", async () => {
  const young = `${RUNNING_PREFIX}turn_young001.json`;
  const { store } = countedStore();
  for (const key of [young, `${RUNNING_PREFIX}turn_oldold01.json`, `${CANCEL_PREFIX}turn_oldold02.json`, `${TURNS_PREFIX}turn_oldold03.json`, ".context/agent/nudges.json"]) await store.put(key, "{}");
  for (const key of [`${RUNNING_PREFIX}turn_oldold01.json`, `${CANCEL_PREFIX}turn_oldold02.json`, `${TURNS_PREFIX}turn_oldold03.json`]) {
    assert.deepEqual((await action(store, { op: "delete", key })).structuredContent, { done: true }, key);
  }
  assert.equal((await action(store, { op: "delete", key: ".context/agent/nudges.json" })).isError, true, "the nudges are never deleted");
  assert.deepEqual([...store._dump().keys()].sort(), [".context/agent/nudges.json", young]);
});
