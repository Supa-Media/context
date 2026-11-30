/**
 * `tex_chat_home` (`src/tools/texChatHome.js`, `src/tools/texChatRecord.js`): a group chat's sealed home in
 * `@context-lc`, and its memory record, reached by Tex only through the Tex service's door (`callTexAction`). The
 * gateway opens the home itself, from the session's own grant (`store.openChatHome`, `http/pinnedDoors.js`, from
 * `session.js` `sessionForChatHome`), and makes the read or write there; Tex holds the folder, never the home's store
 * or session (docs/decisions/texting-assistant/chat-homes.md, tex-service.md).
 *
 * These prove, through the door a Tex turn's call goes by (`callTexAction`, the Tex service's door) as its call goes:
 *   - no argument names a home: whatever is passed, the home opened is the one the grant's door opens;
 *   - a 1:1 grant, a grant without the chat marker, a read-only grant and a grant with no setup row get no home;
 *   - another chat's note key, a path outside the home (another home's included) and any file but the home's two
 *     history files are refused before the home's store is touched;
 *   - the record reaches only the chat the store was built for, and only that chat's own bucket key;
 *   - each request reopens the home from its own grant, as over the service binding;
 *   - a model's tool call never reaches the action.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-28):
 *
 * 1. `ownChatNoteKey` returning true for every key: "another chat's note, a person's and a misshapen key are refused,
 *    and the home's store is never asked" fails.
 * 2. `insideHome` returning true for every path: "a lookup or a file outside this home is refused" fails.
 * 3. `legacyKeyOf` not checking the key against the chat's hash: "the record reaches only this chat's own keys" fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveSession } from "../src/session.js";
import { attachPinnedDoors } from "../src/http/pinnedDoors.js";
import { callTexAction as doorAction, callToolForSession } from "../src/tools/session.js";
import { texChatHome } from "../src/tools/texChatHome.js";
import { createHash } from "node:crypto";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const TOKEN = `cat_group_home_${"1".repeat(24)}`;
const HOME = "tex/groups/orbit-lamp-river";
const OTHER_HOME = "tex/groups/maple-stone-drift";
const ROW = "#00000000-0000-7000-8000-0000000000b1";
const KEY = "a".repeat(64);
const OTHER = "c".repeat(64);
const NOTE = (chat) => `tex/chat:${chat}/notes/01900000-0000-7000-8000-000000000001.md`;

function controlPlane({ clientId = "context_texts_group", scopes = ["context:read", "context:write"], pin = {}, withPin = true, texChatId = KEY } = {}) {
  return {
    async resolveSession() {
      return {
        grantId: "grant_group",
        clientId,
        actorUserId: "user_group",
        scopes,
        defaultWorkspaceId: "ws_chat",
        texChatId,
        workspaces: [
          { workspaceId: "ws_chat", slug: "studio", role: "editor", kind: "shared" },
          ...(withPin
            ? [{ workspaceId: "ws_pin", slug: "context-lc", role: "editor", kind: "shared", grantedNames: ["#reads-as-guest", "#reads-as-chat", ROW, `${ROW}!edit`], setupOnly: true, chatHome: HOME, ...pin }]
            : []),
        ],
      };
    },
  };
}

/** A home's store: notes by key, and every call it is asked, so a refusal can be shown to touch nothing. */
function homeObject(entries = {}) {
  const calls = [];
  return {
    calls,
    async get(key) {
      calls.push(["get", key]);
      return entries[key] ? { etag: entries[key].etag, text: async () => entries[key].text } : null;
    },
    async keysAt(paths) {
      calls.push(["keysAt", paths]);
      return Object.fromEntries(paths.map((path) => [path, false]));
    },
    async put(key, value, options) {
      calls.push(["put", key, value, options]);
    },
  };
}

/**
 * The turn's own store, equipped as a request equips it (`mcpRoute.js` `equip` → `attachPinnedDoors`), with the door
 * opening `homeStore` for whatever session the grant's door asks for. `opened` keeps each door session it was asked.
 */
async function turn(options = {}, homeStore = homeObject(), store = createMemoryStore()) {
  const session = await resolveSession(TOKEN, null, controlPlane(options));
  const opened = [];
  attachPinnedDoors(store, session, async (doorSession) => (opened.push(doorSession), homeStore));
  return { session, store, opened, homeStore };
}

const action = (store, session, args) => doorAction({ name: "tex_chat_home", arguments: args }, store, session);

/** The bucket key a chat's memory record kept at before it had an object: `.context/agent/groups/<sha256(chat)>.json`. */
const legacyRecordKey = (chat) => `.context/agent/groups/${createHash("sha256").update(chat).digest("hex")}.json`;

test("the home opened is the grant's, whatever the arguments name", async () => {
  const { session, store, opened } = await turn();
  for (const extra of [{}, { folder: OTHER_HOME }, { home: OTHER_HOME }, { context: "@other" }, { workspaceId: "ws_other" }, { chatHome: OTHER_HOME }]) {
    const answer = await action(store, session, { do: "open", ...extra });
    assert.deepEqual(answer.structuredContent, { folder: HOME }, JSON.stringify(extra));
  }
  assert.equal(opened.length, 1, "the door opens once a request");
  assert.equal(opened[0].workspaceId, "ws_pin");
  assert.equal(opened[0].chatHome, HOME, "the folder is the grant's setup row's");
});

test("a 1:1 grant, a grant without the chat marker, a read-only grant and one with no setup row get no home", async () => {
  const cases = [
    ["a person's own texts", { clientId: "context_texts" }],
    ["no chat marker", { pin: { grantedNames: ["#reads-as-guest", ROW, `${ROW}!edit`] } }],
    ["no names at all", { pin: { grantedNames: [] } }],
    ["read only", { scopes: ["context:read"] }],
    ["no setup row", { withPin: false }],
    ["a home outside the homes folder", { pin: { chatHome: "guides" } }],
  ];
  for (const [why, options] of cases) {
    const { session, store, opened, homeStore } = await turn(options);
    assert.deepEqual((await action(store, session, { do: "open" })).structuredContent, { shut: "no_door" }, why);
    for (const args of [{ do: "get", key: NOTE(KEY) }, { do: "keys_at", paths: [`${HOME}/voice.md`] }, { do: "ensure_file", path: `${HOME}/history.ledger.json` }, { do: "call", call: { name: "read_note", arguments: { path: `${HOME}/about.md` } } }]) {
      assert.equal((await action(store, session, args)).isError, true, `${why}: ${args.do}`);
    }
    assert.deepEqual(opened, [], why);
    assert.deepEqual(homeStore.calls, [], why);
  }
});

test("another chat's note, a person's and a misshapen key are refused, and the home's store is never asked", async () => {
  const homeStore = homeObject({ [NOTE(KEY)]: { etag: "e1", text: "ours" }, [NOTE(OTHER)]: { etag: "e2", text: "theirs" } });
  const { session, store } = await turn({}, homeStore);
  for (const key of [NOTE(OTHER), `tex/person:ws_pin/notes/01900000-0000-7000-8000-000000000001.md`, `tex/chat:${KEY}/state/x.json`, `tex/chat:${KEY}/notes/../state/x.json`, `${HOME}/about.md`, ".context/agent/nudges.json", 7, null]) {
    assert.equal((await action(store, session, { do: "get", key })).isError, true, String(key));
  }
  assert.deepEqual(homeStore.calls, []);
  assert.deepEqual((await action(store, session, { do: "get", key: NOTE(KEY) })).structuredContent, { found: true, etag: "e1", text: "ours" });
});

test("a grant for another chat reads none of this chat's notes", async () => {
  const homeStore = homeObject({ [NOTE(KEY)]: { etag: "e1", text: "ours" } });
  const { session, store } = await turn({ texChatId: OTHER }, homeStore);
  assert.equal((await action(store, session, { do: "get", key: NOTE(KEY) })).isError, true);
  assert.deepEqual(homeStore.calls, []);
});

test("a lookup or a file outside this home is refused", async () => {
  const { session, store, homeStore } = await turn();
  for (const paths of [[`${OTHER_HOME}/voice.md`], [`${HOME}/voice.md`, `${OTHER_HOME}/voice.md`], [`${HOME}/../maple-stone-drift/voice.md`], ["guides/a.md"], [HOME], [`${HOME}x/voice.md`], "a.md", Array(33).fill(`${HOME}/a.md`)]) {
    assert.equal((await action(store, session, { do: "keys_at", paths })).isError, true, JSON.stringify(paths).slice(0, 80));
  }
  for (const path of [`${OTHER_HOME}/history.ledger.json`, `${HOME}/about.md`, `${HOME}/x/history.ledger.json`, "tex/history.ledger.json"]) {
    assert.equal((await action(store, session, { do: "ensure_file", path })).isError, true, path);
  }
  assert.deepEqual(homeStore.calls, []);
  // The home's own: the lookup, and its history file's marker, made only where none is.
  assert.deepEqual((await action(store, session, { do: "keys_at", paths: [`${HOME}/voice.md`] })).structuredContent, { keys: { [`${HOME}/voice.md`]: false } });
  await action(store, session, { do: "ensure_file", path: `${HOME}/history.ledger.json` });
  assert.deepEqual(homeStore.calls.at(-1), ["put", `${HOME}/history.ledger.json`, '{"tex-history-view":1}', { onlyIf: { absent: true }, httpMetadata: { contentType: "application/json" } }]);
});

test("the home's kept-keys lookup and history files, as Tex's kept-keys path asks them: one lookup, then the files made where none is", async () => {
  const { session, store, homeStore } = await turn();
  const paths = [`${HOME}/voice.md`, `${HOME}/about.md`, `${HOME}/history.md`, `${HOME}/history.ledger.json`, `${HOME}/conversations.ledger.json`];
  const { keys } = (await action(store, session, { do: "keys_at", paths })).structuredContent;
  assert.deepEqual({ voice: keys[paths[0]], about: keys[paths[1]] }, { voice: false, about: false });
  for (const path of [paths[3], paths[4]]) {
    if (keys[path] === false) assert.equal((await action(store, session, { do: "ensure_file", path })).isError, undefined, path);
  }
  assert.deepEqual(homeStore.calls.map(([op, key]) => (op === "put" ? key : op)), ["keysAt", `${HOME}/history.ledger.json`, `${HOME}/conversations.ledger.json`]);
});

test("a tool call in the home runs as the home's session, on the home's store", async () => {
  const { session, store, opened, homeStore } = await turn();
  const asked = [];
  const result = await texChatHome({ do: "call", call: { name: "read_note", arguments: { path: `${HOME}/about.md` } }, folder: OTHER_HOME }, store, {
    callTool: async (params, callStore, callSession) => (asked.push({ params, callStore, callSession }), { content: [{ type: "text", text: "ok" }] }),
  });
  assert.deepEqual(result, { content: [{ type: "text", text: "ok" }] });
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].params, { name: "read_note", arguments: { path: `${HOME}/about.md` } });
  assert.equal(asked[0].callStore, homeStore, "the home's store, never the turn's");
  assert.equal(asked[0].callSession, opened[0], "the door's own session, clamped by sessionForChatHome");
  assert.equal(asked[0].callSession.scope, "team", "never the private tier");
  assert.equal(asked[0].callSession.chatHome, HOME);
  assert.equal((await texChatHome({ do: "call", call: {} }, store, { callTool: async () => assert.fail("no call") })).isError, true);
});

test("each request reopens the home from its own grant, as over the service binding", async () => {
  const first = await turn();
  const second = await turn({ texChatId: OTHER, pin: { chatHome: OTHER_HOME } });
  assert.deepEqual((await action(first.store, first.session, { do: "open" })).structuredContent, { folder: HOME });
  assert.deepEqual((await action(second.store, second.session, { do: "open" })).structuredContent, { folder: OTHER_HOME });
  // The first grant's request can't be made to read the second's, nor the second the first's.
  assert.equal((await action(first.store, first.session, { do: "keys_at", paths: [`${OTHER_HOME}/voice.md`] })).isError, true);
  assert.equal((await action(second.store, second.session, { do: "get", key: NOTE(KEY) })).isError, true);
  assert.equal(first.opened.length, 1);
  assert.equal(second.opened.length, 1);
});

/** A turn store built for `chats`, as `storeForBinding` builds one (`store/texRouting.js` lays `texChats` on). */
function recordStore(chats) {
  const store = createMemoryStore();
  Object.defineProperty(store, "texChats", { value: Object.freeze([...chats]), enumerable: false });
  return store;
}

test("the record reaches only this chat's own keys", async () => {
  const legacy = legacyRecordKey(KEY);
  const theirs = legacyRecordKey(OTHER);
  const recordRead = (store, key) => doorAction({ name: "tex_chat_home", arguments: { do: "record_read", chat: KEY, legacy: key } }, store, null);
  const recordWrite = (store, key, text) => doorAction({ name: "tex_chat_home", arguments: { do: "record_write", chat: KEY, legacy: key, text } }, store, null);
  // A store built for no chat: the bucket record, at this chat's own key only.
  const bucket = recordStore([]);
  await bucket.put(theirs, "theirs");
  await bucket.put(".context/agent/nudges.json", "nudges");
  for (const key of [theirs, ".context/agent/nudges.json", ".context/agent/groups/x.json", `${legacy}/../nudges.json`, "notes/a.md"]) {
    assert.equal((await recordRead(bucket, key)).isError, true, key);
    assert.equal((await recordWrite(bucket, key, "x")).isError, true, key);
  }
  assert.equal(await (await bucket.get(theirs)).text(), "theirs", "another chat's record untouched");
  assert.deepEqual((await recordWrite(bucket, legacy, "ours")).structuredContent, { kept: true });
  assert.equal((await recordRead(bucket, legacy)).structuredContent.text, "ours");
  // A store built for another chat keeps nothing for this one and never reads its bucket copy.
  const other = recordStore([OTHER]);
  await other.put(legacy, "ours");
  assert.equal((await recordRead(other, legacy)).structuredContent.not_kept, "not_this_chat");
  assert.equal((await recordWrite(other, legacy, "x")).structuredContent.not_kept, "not_this_chat");
  assert.equal(await (await other.get(legacy)).text(), "ours", "the bucket copy untouched");
});

test("a model's call, Tex's included, is told there is no such tool", async () => {
  const rules = { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] };
  const { session, store, opened, homeStore } = await turn({}, homeObject(), withPrivacyAuthority(withServedTree(createMemoryStore()), { rules }));
  store.actor = { workspaceId: "ws_chat", userId: "user_group", clientId: "context_texts_group", workspaceKind: "shared", role: "editor" };
  for (const args of [{ do: "open" }, { do: "get", key: NOTE(KEY) }, { do: "call", call: { name: "read_note", arguments: { path: `${HOME}/about.md` } } }, { do: "record_read", chat: KEY, legacy: legacyRecordKey(KEY) }]) {
    const result = await callToolForSession({ name: "tex_chat_home", arguments: args }, store, session);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /unknown tool/);
  }
  assert.deepEqual(opened, []);
  assert.deepEqual(homeStore.calls, []);
  // And the door answers it only by its own name.
  assert.equal((await doorAction({ name: "tex_chat_home_x", arguments: { do: "open" } }, store, session)).isError, true);
});
