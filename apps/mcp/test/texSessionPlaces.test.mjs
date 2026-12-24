/**
 * The session check (`src/tools/ownWorkspaceSession.js`) where Context opens a chat's ledger itself: a turn's history,
 * the Mail checker's lines and a report's recent turns. Each case fails without the check it covers (run and reverted,
 * 2026-12-24).
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { decorateRequestStore } from "../src/http/requestStore.js";
import { armDoorMailChecker } from "../src/tools/doorMailChecker.js";
import { chatHistoryFor } from "../src/tools/texTurnHistory.js";

const GROUP = "a".repeat(64);
const own = { actorClientId: "context_texts", actorUserId: "user_sp", workspaceId: "ws_sp", workspaceKind: "personal", role: "owner" };
const OTHERS = [
  { ...own, role: "editor" },
  { ...own, role: "member" },
  { ...own, role: undefined },
  { ...own, workspaceKind: "shared" },
  { ...own, workspaceKind: undefined },
];
const group = { ...own, workspaceKind: "shared", role: "editor", actorClientId: "context_texts_group", texChatId: GROUP };

/** A store whose `texLedger` notes each ledger it opens and each chat appended to. */
function storeOf() {
  const opened = [];
  const wrote = [];
  const turn = "turn-places-0000";
  const said = (seq, text) => ({ seq, kind: "text", event: "text", from: { kind: "person", name: "ada" }, text });
  const entries = [said(4, "yes"), { seq: 3, kind: "reply", turn }, { seq: 2, kind: "text", from: { kind: "tex" }, turn, delivered: true, text: "Where to?" }, said(1, "lunch?")];
  const texLedger = (key) => {
    opened.push(key);
    return { read: async () => ({ entries }), append: async (chat) => (wrote.push(chat), { ok: true }) };
  };
  return { opened, wrote, texLedger };
}

test("a turn's history: the session check, and a group chat's as before", async () => {
  const store = storeOf();
  assert.equal((await chatHistoryFor(store, own)).length, 2);
  assert.deepEqual(store.opened, [null]);
  for (const session of OTHERS) {
    const other = storeOf();
    assert.deepEqual(await chatHistoryFor(other, session), []);
    assert.deepEqual(other.opened, []);
  }
  const chat = storeOf();
  assert.deepEqual(await chatHistoryFor(chat, group), [{ role: "user", text: "@ada: lunch?" }, { role: "assistant", text: "Where to?" }]);
  assert.deepEqual(chat.opened, [GROUP]);
});

test("the Mail checker's lines: the session check, with the checker still armed", async () => {
  const turn = { egress: { turn: { question: "yes", history: [] }, group: { from: "ada", people: ["ada"] } } };
  const arm = async (session) => {
    const store = storeOf();
    const given = { ...session };
    const flush = armDoorMailChecker(given, {}, turn, store, { turn: "turn-places-0001" });
    given.ledger?.write([{ id: "m1", kind: "mail" }]);
    await flush();
    assert.equal(typeof given.mailChecker, "function");
    return { given, store };
  };
  const mine = await arm(own);
  assert.deepEqual([mine.store.opened, mine.store.wrote], [[null], ["texts"]]);
  for (const session of OTHERS) {
    const { given, store } = await arm(session);
    assert.equal(given.ledger, undefined);
    assert.deepEqual([store.opened, store.wrote], [[], []]);
  }
  const chat = await arm(group);
  assert.deepEqual([chat.store.opened, chat.store.wrote], [[GROUP], [GROUP]]);
});

test("a report's recent turns: the session check", async () => {
  const env = { TEXTING: { recentTurns: async ({ read }) => (await read({}), { turns: [{ role: "user", text: "KEPT" }] }) } };
  const recent = async (session) => {
    const store = storeOf();
    decorateRequestStore(store, { session, env, controlPlane: {}, ctx: null, request: new Request("https://context.example/mcp"), origin: null });
    return { turns: await store.texRecentTurns(5), opened: store.opened };
  };
  assert.deepEqual(await recent(own), { turns: [{ role: "user", text: "KEPT" }], opened: [null] });
  for (const session of [...OTHERS, group]) assert.deepEqual(await recent(session), { turns: [], opened: [] });
});
