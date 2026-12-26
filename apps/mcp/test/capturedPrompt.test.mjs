/**
 * THE PROMPT WORDS A DEVELOPER'S OWN 1:1 KEEPS FOR 30 DAYS (`timing.rounds[].capture` on a `reply` entry, written by
 * Tex) STAY OUT OF EVERY READ THAT HANDS BACK WHOLE ENTRIES (`src/texStore/capturedPrompt.js`). The reads
 * behind a developer's `tex_dev` with `full: true` (`tex_ledger`, `tex_lab_ledger`) show them, and only before `until`.
 *
 * Fails on main (2026-12-24): a capture 45 days old still showed in `tex/history.ledger.json`, and one with a
 * full-size tool list made that file answer no entries and no `before`, so nothing older could be reached.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-12-24)
 *
 * 1. `historyPage` without `withoutCaptures`: the expired, both full-size, the paging and "own history read" tests fail.
 * 2. `historyPage` naming no `before` when nothing fits: "one entry too long for any page" fails.
 * 3. `sealedLedger` without it: the history file's row, the Tex page and Download fail.
 * 4. `oneChatRead` without it: "What Tex sees" fails. 5. `oneChatBackfillLedger` without it: the backfill fails.
 * 6. `tex_ledger`'s `read`, its `read_many`, or `tex_lab_ledger` without `datedCaptures`: "the staff reads" fails.
 * 7. `datedCaptures` ignoring the date, or never keeping words: "the staff reads" fails.
 *
 * Every value here is made up. This repository is public.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { oneChatBackfillLedger } from "../src/http/threadsBackfillDoor.js";
import { ledgerView } from "../src/http/texPage/ledger.js";
import { handleTexStoreDoor } from "../src/texStore/door.js";
import { HISTORY_VIEW_MARKER, withHistoryView } from "../src/texStore/historyView.js";
import { texLedger } from "../src/texStore/ledger.js";
import { texObjects } from "../src/texStore/objects.js";
import { oneChatRead } from "../src/texStore/texViews.js";
import { serveTexStore } from "../src/texStore/wire.js";
import { HISTORY_READ_CHARS, readOwnHistory } from "../src/tools/notes/historyRead.js";
import { groupHistoryPage } from "../src/tools/notes/groupHistoryRead.js";
import { toolReadNote } from "../src/tools/notes/read.js";
import { texLabLedgerAction } from "../src/tools/texLabLedger.js";
import { texLedgerAction } from "../src/tools/texLedger.js";
import { durableSql } from "./texStoreFixture.mjs";

const DAY = 24 * 60 * 60 * 1000;
const CHAT = "texts";
const GROUP = "c".repeat(64);
const PLANTED = "planted-prompt-words";
/** The tool list's size in the staging check of 2026-12-24, and the most one turn keeps. */
const FULL_TOOLS = 89_205;
const MOST_KEPT = 96_000;

const wordsOf = (chars) => `${PLANTED} ${"tool ".repeat(chars)}`.slice(0, chars);

/** A reply whose second round kept `chars` of prompt words `daysAgo` days ago, as Tex writes it. */
function capturedReply(id, { chars, daysAgo }) {
  const at = Date.now() - daysAgo * DAY;
  return {
    id,
    kind: "reply",
    at,
    turn: `turn-${id}`,
    text: `reply ${id}`,
    timing: {
      waitMs: 5,
      rounds: [
        { ms: 10, prompt: { modules: [{ id: "harness/note", n: 12 }] } },
        { ms: 20, prompt: { modules: [{ id: "harness/tools", n: chars }] }, capture: { until: at + 30 * DAY, words: { "0badcafe": wordsOf(chars) }, over: ["harness/system"] } },
      ],
    },
  };
}
const said = (id, text, daysAgo = 50) => ({ id, kind: "text", at: Date.now() - daysAgo * DAY, text });

function stored(entries, chat = CHAT) {
  const sql = durableSql();
  const object = { ...texObjects(sql), ledger: texLedger(sql) };
  for (const entry of entries) object.ledger.append(chat, [entry]);
  return object;
}
const PRIVATE_OWNER = [{ current: true, kind: "personal", role: "owner", tier: "private" }];
/** The person's own store: their ledger over the wire answers later. */
function ownStore(object) {
  const remote = { read: async (chat, options) => object.ledger.read(chat, options) };
  return { contexts: PRIVATE_OWNER, texLedger: (group) => (group === null ? remote : null), head: async () => null, get: async () => null };
}

const FULL = { chars: FULL_TOOLS, daysAgo: 0 };
const EXPIRED = { chars: 10_000, daysAgo: 45 };

test("the history file read: a capture 45 days old shows none of its words", async () => {
  const object = stored([said("a", "hello"), capturedReply("b", EXPIRED), said("c", "thanks", 44)]);
  const answer = await toolReadNote(ownStore(object), "private", [], new Map(), "tex/history.ledger.json");
  const text = answer.content[0].text;
  assert.equal(text.includes(PLANTED), false);
  const body = JSON.parse(text.slice(text.indexOf("{")));
  assert.deepEqual(body.entries.map((entry) => entry.id), ["a", "b", "c"]);
  // The rest of the round's timing is as it was.
  assert.deepEqual(body.entries[1].timing.rounds[1], { ms: 20, prompt: { modules: [{ id: "harness/tools", n: 10_000 }] } });
});

for (const chars of [FULL_TOOLS, MOST_KEPT]) {
  test(`the history file read: a capture of ${chars} characters leaves every entry readable`, async () => {
    const body = JSON.parse(await readOwnHistory(ownStore(stored([said("a", "hello"), said("b", "tools?"), capturedReply("c", { chars, daysAgo: 0 })]))));
    assert.deepEqual(body.entries.map((entry) => entry.id), ["a", "b", "c"]);
    assert.equal(body.view.older, false);
    assert.equal(JSON.stringify(body).includes(PLANTED), false);
  });
}

/** Every page of the person's own history file, newest first, following `view.before`. */
async function pages(store) {
  const out = [];
  let before = null;
  for (let n = 0; n < 60; n += 1) {
    const text = await readOwnHistory(store, { before });
    assert.ok(text.length <= HISTORY_READ_CHARS);
    const body = JSON.parse(text);
    out.push(body);
    if (body.view.before === undefined) return out;
    assert.ok(before === null || body.view.before < before, "each page starts further back");
    before = body.view.before;
  }
  throw new Error("paging never ended");
}

test("paging a chat of full-size and expired captures gives entries and `before`, and reaches every entry once", async () => {
  const entries = [];
  for (let n = 0; n < 40; n += 1) entries.push(said(`t${n}`, "x".repeat(4_000)), capturedReply(`r${n}`, n % 2 === 0 ? FULL : EXPIRED));
  const read = await pages(ownStore(stored(entries)));
  assert.ok(read.length > 1);
  assert.ok(read[0].entries.length > 0);
  assert.equal(Number.isSafeInteger(read[0].view.before), true);
  assert.ok(read.every((page) => page.entries.length > 0));
  assert.deepEqual(read.reverse().flatMap((page) => page.entries.map((entry) => entry.id)), entries.map((entry) => entry.id));
  assert.equal(JSON.stringify(read).includes(PLANTED), false);
});

test("one entry too long for any page is named as left out and paged past, never a dead end", async () => {
  const read = await pages(ownStore(stored([said("a", "hello"), said("long", "y".repeat(HISTORY_READ_CHARS + 1)), said("c", "thanks")])));
  assert.deepEqual(read.flatMap((page) => page.entries.map((entry) => entry.id)), ["c", "a"]);
  const stuck = read.find((page) => page.entries.length === 0);
  assert.deepEqual(stuck.view, { shown: 0, older: true, before: 2, tooLong: 2 });
});

/** A caller of the object's door, as the control plane's export is. */
function doorOf(object, owner) {
  const env = { GATEWAY_SECRET: "fake-gateway-secret", TEX_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => serveTexStore(object, request) }) } };
  const controlPlane = { openTexStoreTicket: async () => ({ workspaceId: "w1", owners: [owner] }) };
  return (call) =>
    handleTexStoreDoor(
      new Request("https://gateway.test/internal/tex-store", {
        method: "POST",
        headers: { authorization: "Bearer fake-gateway-secret", "x-tex-ticket": "fake-ticket", "x-tex-owner": owner, "x-tex-call": encodeURIComponent(JSON.stringify(call)) },
      }),
      env,
      { controlPlane },
    );
}

const SESSION = { accessToken: "fake-token" };
/** The person's own session on their own workspace, as `tex_ledger` requires. */
const OWN = { workspaceKind: "personal", role: "owner", workspaceId: "w1" };
const NEWEST = { before: Number.MAX_SAFE_INTEGER, limit: 50 };

test("every read of whole entries leaves the words out, in date or not, and still shows the reply", async (t) => {
  const entries = [said("a", "hello"), capturedReply("old", EXPIRED), capturedReply("new", FULL)];
  const own = stored(entries);
  const group = stored(entries, GROUP);
  const env = { TEX_STORE: { idFromName: (name) => ({ name, toString: () => name }), get: () => ({ fetch: (request) => serveTexStore(own, request) }) } };
  const row = `tex/chat:${GROUP}/files/n-history.json`;
  const groupView = { noteAt: async () => ({ key: row }), texLedger: () => ({ read: async (chat, options) => group.ledger.read(chat, options) }) };
  const historyFile = async () => {
    const objects = withHistoryView(own);
    const key = "notes/01890000-0000-7000-8000-000000000021.json";
    await objects.put(key, HISTORY_VIEW_MARKER);
    return new TextDecoder().decode(objects.get(key).body);
  };
  const readers = [
    ["the person's own history read", () => readOwnHistory(ownStore(own))],
    ["a group chat's history page", async () => JSON.stringify(await groupHistoryPage(groupView, "tex/groups/orbit-lamp-river/history.ledger.json", "team", { before: 99 }))],
    ["the history file's row", historyFile],
    ["Tex page: history", async () => JSON.stringify(await ledgerView(env, { timeZone: "UTC" }, { kind: "me", owner: { person: "w1" } }, { view: "raw" }))],
    ["Download as folders", async () => (await doorOf(own, "person:w1")({ op: "ledger_read", chat: CHAT, options: { after: 0, limit: 50 } })).text()],
    ["What Tex sees and recent turns", async () => JSON.stringify(await oneChatRead(own.ledger, CHAT)(CHAT, NEWEST))],
    ["the conversations backfill", async () => JSON.stringify(await oneChatBackfillLedger(own.ledger, CHAT).read(CHAT, NEWEST))],
  ];
  for (const [name, read] of readers) {
    await t.test(name, async () => {
      const out = await read();
      assert.equal(out.includes(PLANTED), false, "none of the kept words");
      assert.equal(out.includes("0badcafe"), false, "nor their fingerprints");
      for (const reply of ["reply old", "reply new"]) assert.ok(out.includes(reply), reply);
    });
  }
});

test("the staff reads behind tex_dev show a capture's words until its date, and none after", async () => {
  const object = stored([capturedReply("old", EXPIRED), capturedReply("new", FULL), { ...capturedReply("odd", FULL), timing: { rounds: [{ capture: { words: { "0badcafe": PLANTED } } }] } }]);
  const store = ownStore(object);
  const one = (await texLedgerAction(store, { op: "read", chat: CHAT, options: { after: 0, limit: 50 } }, OWN)).structuredContent.value;
  const many = (await texLedgerAction(store, { op: "read_many", reads: [{ chat: CHAT, options: { after: 0, limit: 50 } }] }, OWN)).structuredContent.value[0].value;
  const lab = (await texLabLedgerAction({ op: "read", owner: { person: "w1" }, chat: CHAT, options: { after: 0, limit: 50 } }, SESSION, { controlPlane: { texLabReach: async () => true }, ledgerOf: () => object.ledger })).structuredContent.value;
  for (const { entries } of [one, many, lab]) {
    const [old, fresh, odd] = entries.map((entry) => entry.timing.rounds.at(-1).capture);
    assert.deepEqual(old.words, {});
    assert.equal(Number.isFinite(old.until), true, "its date stays, so a reader can tell it ran out");
    assert.equal(fresh.words["0badcafe"], wordsOf(FULL_TOOLS));
    assert.deepEqual(fresh.over, ["harness/system"]);
    assert.deepEqual(odd.words, {}, "a capture with no date shows nothing");
  }
});

test("reading changes nothing kept: the stored entry still holds its capture", async () => {
  const object = stored([capturedReply("new", FULL)]);
  await readOwnHistory(ownStore(object));
  await texLedgerAction(ownStore(object), { op: "read", chat: CHAT, options: NEWEST }, OWN);
  assert.equal(object.ledger.read(CHAT, NEWEST).entries[0].timing.rounds[1].capture.words["0badcafe"].length, FULL_TOOLS);
});
