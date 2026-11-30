/**
 * A GROUP CHAT'S HISTORY, READ OUTSIDE A TURN (`packages/shared/src/texContract/membersSeal.cjs`,
 * `src/texStore/sealedLedger.js`; the owner's security review, 2026-11-30). Its people read it in its history and
 * conversations files, on the Tex page and in Download as folders, and a developer in it reads it in the Lab. In none of
 * these does anything said while someone in the chat now was away show, unless a member released it to them, and no
 * entry carries a plain hash of anyone's number (`from.who`, `people`). A turn's own reads are its own seal's, so the
 * object's reads for the gateway's turns stay whole.
 *
 * Fails on main: none of these readers reads the members log, and each shows the pre-join text and the hashes.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-11-30)
 *
 * 1. `sealedAnswer` keeping every entry: every "left out" assertion below fails (history file, conversations, door, Tex page, Lab,
 *    records).
 * 2. `shownEntry` returning the entry as it is: every "no plain hash" assertion fails.
 * 3. `wire.js` reading `ledger_read` unsealed for the door: "Download as folders" fails.
 * 4. `sealedLedger` not sealing a threads ledger by whole thread: "the conversations file" fails on the thread whose
 *    later entry carries only texts after the join.
 * 5. `sealedLedger` returning the ledger as it is: every row of "every reader outside a turn" that holds pre-join words
 *    fails (history, conversations, Tex page history, conversations, the pre-join conversation, pages and records,
 *    Download, tex_lab_ledger) and so does the Lab's count; only the after-join conversation row passes, as it should.
 * 6. `OUTSIDE_REFUSED` emptied: the five refused door rows (desk, ledger_oldest, rounds_get, warm_get, frozen_get) fail.
 * 7. `shownEntry` returning the entry as it is: the hash rows fail for the history file, the Tex page's history,
 *    Download and tex_lab_ledger; the conversations, pages and records views never carry `from` or `people` at all.
 *
 * Every value here is obviously fake. This repository is public.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { roomSealOf, sealedAnswer } from "../../../packages/shared/src/texContract/membersSeal.cjs";
import { texLedger } from "../src/texStore/ledger.js";
import { texObjects } from "../src/texStore/objects.js";
import { HISTORY_VIEW_MARKER, CONVERSATIONS_VIEW_MARKER, withHistoryView } from "../src/texStore/historyView.js";
import { serveTexStore } from "../src/texStore/wire.js";
import { handleTexStoreDoor } from "../src/texStore/door.js";
import { sealedLedger } from "../src/texStore/sealedLedger.js";
import { pageViews } from "../src/texStore/pageViews.js";
import { ledgerView } from "../src/http/texPage/ledger.js";
import { texLabLedgerAction } from "../src/tools/texLabLedger.js";
import { durableSql } from "./texStoreFixture.mjs";

const KEY = "c".repeat(64);
const ADA = "a".repeat(32); // here since before the log
const CY = "e".repeat(32); // joined at T_JOIN
const GONE = "f".repeat(32); // left: reads nothing here, seals nothing
const WHO = "9".repeat(64); // a plain hash of a number, as old entries carry
const T_START = Date.UTC(2026, 11, 1, 12);
const T_JOIN = T_START + 3_600_000;
const PRE = T_JOIN - 60_000;
const POST = T_JOIN + 60_000;
const eid = (at) => `${at}-000001`;

const members = (snap, at, extra = {}) => ({
  id: `m${snap}`,
  kind: "step",
  at,
  step: "members",
  ok: true,
  output: { snap, part: 0, of: 1, started: T_START, members: { [ADA]: [[null, null]], [CY]: [[T_JOIN, null]], [GONE]: [[null, T_START + 1]] }, releases: [], ...extra },
});
const said = (at, words, extra = {}) => ({ id: `ev${at}`, eid: eid(at), kind: "text", at, from: { kind: "person", who: WHO, name: "Ada" }, people: "8".repeat(64), text: words, ...extra });
const day = (date, words) => ({ id: `d${date}`, kind: "day", at: POST + 1000, day: date, text: words });

function groupObject(extra = []) {
  const sql = durableSql();
  const stored = { ...texObjects(sql), ledger: texLedger(sql) };
  stored.ledger.append(KEY, [members("s1", T_JOIN), said(PRE, "the secret plan"), said(POST, "lunch at noon"), ...extra]);
  return stored;
}
const shows = (value, words) => JSON.stringify(value).includes(words);
const hashes = (value) => JSON.stringify(value).includes(WHO) || JSON.stringify(value).includes("8".repeat(64));

test("the seal: someone here now who was away seals what was said then; a release to them opens it; one who left seals nothing", () => {
  const seal = roomSealOf([members("s1", T_JOIN)]);
  assert.equal(seal.sealedAt(PRE), true);
  assert.equal(seal.sealedAt(POST), false);
  const released = roomSealOf([members("s2", T_JOIN, { releases: [{ id: "rabcdef1234", by: ADA, to: CY, spans: [[null, T_JOIN]], at: POST }] })]);
  assert.equal(released.sealedAt(PRE), false);
  const stopped = roomSealOf([members("s3", T_JOIN, { releases: [{ id: "rabcdef1234", by: ADA, to: CY, spans: [[null, T_JOIN]], at: POST, stopped: POST + 1 }] })]);
  assert.equal(stopped.sealedAt(PRE), true, "a stopped release seals it again");
  // A day summary is sealed by its day, a thread by any text of its; the log's own steps are kept.
  assert.equal(seal.sealedEntry({ kind: "day", day: "2026-12-01", at: POST }), true);
  assert.equal(seal.sealedEntry({ kind: "day", day: "2026-12-05", at: POST }), false);
  assert.equal(seal.sealedEntry({ kind: "thread", thread: "t1", at: POST, texts: [eid(PRE)] }), true);
  assert.equal(seal.sealedEntry(members("s4", POST)), false);
  // No log: nothing sealed, but no plain hash either.
  assert.equal(roomSealOf([]), null);
  const open = sealedAnswer({ entries: [said(PRE, "x")] }, null);
  assert.equal(open.entries.length, 1);
  assert.equal(hashes(open), false);
  // A members step that isn't a whole snapshot seals everything but the log's own steps (fail closed).
  const broken = roomSealOf([{ kind: "step", step: "members", at: POST, output: { snap: "s9", part: 1, of: 2, started: T_START, members: {} } }]);
  assert.equal(broken.broken, true);
  assert.equal(broken.sealedEntry(said(POST, "x")), true);
});

test("the history file a group chat's people read leaves pre-join talk out, counts it, and carries no plain hash", async () => {
  const stored = groupObject([day("2026-12-01", "they planned the secret plan")]);
  const objects = withHistoryView(stored);
  const key = "notes/01890000-0000-7000-8000-000000000001.json";
  await objects.put(key, HISTORY_VIEW_MARKER);
  const shown = JSON.parse(new TextDecoder().decode(objects.get(key).body));
  assert.equal(shows(shown, "secret plan"), false, "left out, and so is the day it was summed up in");
  assert.equal(shows(shown, "lunch at noon"), true);
  assert.equal(shown.view.sealed, 2);
  assert.equal(hashes(shown), false);
});

test("the conversations file leaves out a thread with any text from before the join, its later entries included", async () => {
  const stored = groupObject();
  stored.ledger.append(`${KEY}.threads`, [
    { id: "th1", kind: "thread", thread: "t1", at: PRE, title: "Secret plan", texts: [eid(PRE)] },
    { id: "th2", kind: "thread", thread: "t1", at: POST, title: "Secret plan, round two", texts: [eid(POST)] },
    { id: "th3", kind: "thread", thread: "t2", at: POST, title: "Lunch", texts: [eid(POST)] },
  ]);
  const objects = withHistoryView(stored);
  const key = "notes/01890000-0000-7000-8000-000000000002.json";
  await objects.put(key, CONVERSATIONS_VIEW_MARKER);
  const shown = JSON.parse(new TextDecoder().decode(objects.get(key).body));
  assert.deepEqual(shown.threads.map((thread) => thread.title), ["Lunch"]);
});

function door(stored) {
  const env = { GATEWAY_SECRET: "fake-gateway-secret", TEX_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => serveTexStore(stored, request) }) } };
  const controlPlane = { openTexStoreTicket: async () => ({ workspaceId: "w1", owners: [`chat:${KEY}`] }) };
  return (call) =>
    handleTexStoreDoor(
      new Request("https://gateway.test/internal/tex-store", {
        method: "POST",
        headers: { authorization: "Bearer fake-gateway-secret", "x-tex-ticket": "fake-ticket", "x-tex-owner": `chat:${KEY}`, "x-tex-call": encodeURIComponent(JSON.stringify(call)) },
      }),
      env,
      { controlPlane },
    );
}

test("Download as folders reads a group chat's ledger through the door sealed, and none of the object's other copies of its words", async () => {
  const stored = groupObject();
  const call = door(stored);
  const page = await (await call({ op: "ledger_read", chat: KEY, options: { after: 0, limit: 50 } })).json();
  assert.equal(shows(page, "secret plan"), false);
  assert.equal(shows(page, "lunch at noon"), true);
  assert.equal(page.sealed, 1);
  assert.equal(hashes(page), false);
  for (const op of ["desk", "ledger_oldest", "warm_get", "frozen_get", "rounds_get"]) assert.equal((await call({ op, chat: KEY, key: "k", step: "fd" })).status, 422, op);
  // The gateway's own turns read the object whole: their seal is the turn's.
  const own = await serveTexStore(stored, new Request("https://tex-store.internal/", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ledger_read", chat: KEY, options: { after: 0, limit: 50 } })) } }));
  assert.equal(shows(await own.json(), "secret plan"), true);
});

test("the Tex page's history and records read the chat sealed", async () => {
  const stored = groupObject([
    { id: "r1", kind: "reply", at: PRE + 1, turn: "turn1", text: "Got it: the secret plan", covers: [eid(PRE)] },
    { id: "r2", kind: "reply", at: POST + 1, turn: "turn2", text: "Noon works", covers: [eid(POST)] },
  ]);
  const env = { TEX_STORE: { idFromName: (name) => ({ name, toString: () => name }), get: () => ({ fetch: (request) => serveTexStore(stored, request) }) } };
  const raw = await ledgerView(env, { timeZone: "UTC" }, { kind: "group", owner: { chat: KEY } }, { view: "raw" });
  assert.equal(shows(raw, "secret plan"), false);
  assert.equal(shows(raw, "Noon works"), true);
  assert.equal(raw.sealed, 2);
  assert.equal(hashes(raw), false);
  // The records the page lists, rebuilt from the same log (`pageViews.js`), as the object builds them.
  const records = pageViews(() => sealedLedger(stored.ledger)).list("thinking", { chat: KEY });
  assert.equal(shows(records, "secret plan"), false);
  assert.equal(shows(records, "lunch at noon"), true);
});

test("the Lab reads a group chat sealed, counting what it left out and showing none of it", async () => {
  const stored = groupObject();
  const d = { controlPlane: { texLabReach: async () => true }, ledgerOf: () => stored.ledger };
  const session = { accessToken: "cat_fake_developer_token_0000000000" };
  const result = await texLabLedgerAction({ op: "read", owner: { chat: KEY }, chat: KEY, options: { before: Number.MAX_SAFE_INTEGER, limit: 50 } }, session, d);
  const value = result.structuredContent.value;
  assert.equal(shows(value, "secret plan"), false);
  assert.equal(shows(value, "lunch at noon"), true);
  assert.equal(value.sealed, 1);
  assert.equal(hashes(value), false);
});

/**
 * Every reader outside a turn, one subtest each (Patrick's review, 2026-11-30): a sentence planted in everything said
 * before the join (a text, Tex's reply to it, a thread, a page it wrote, a day summary) never appears in any of them;
 * no plain hash of a number does either; and what was said after the join still shows, so no reader passes by showing
 * nothing. The door's five other copies of a chat's words are refused outright.
 */
const PLANTED = /planted.?7f3a/i;
const AFTER_WORDS = /noon.?menu/i;

function plantedObject() {
  const stored = groupObject([
    said(PRE + 1, "planted 7f3a: meet at the warehouse", { id: "evp1", eid: eid(PRE + 1) }),
    { id: "rp1", kind: "reply", at: PRE + 2, turn: "turnp", text: "Noted, planted 7f3a", covers: [eid(PRE + 1)] },
    { id: "tp1", kind: "tool", at: PRE + 3, turn: "turnp", name: "write_note", ok: true, args: { path: "planted-7f3a.page.md" } },
    day("2026-12-01", "They agreed planted 7f3a."),
    said(POST + 1, "noon menu please", { id: "evq1", eid: eid(POST + 1) }),
    { id: "rq1", kind: "reply", at: POST + 2, turn: "turnq", text: "Here's the noon menu", covers: [eid(POST + 1)] },
    { id: "tq1", kind: "tool", at: POST + 3, turn: "turnq", name: "write_note", ok: true, args: { path: "noon-menu.page.md" } },
  ]);
  stored.ledger.append(`${KEY}.threads`, [
    { id: "thp", kind: "thread", thread: "t1", at: PRE + 1, title: "Planted 7f3a", texts: [eid(PRE + 1)] },
    { id: "thq", kind: "thread", thread: "t2", at: POST + 1, title: "Noon menu", texts: [eid(POST + 1)] },
  ]);
  return stored;
}

test("every reader outside a turn: nothing said before the join, no plain hash, and what came after still shows", async (t) => {
  const stored = plantedObject();
  const objects = withHistoryView(stored);
  const historyKey = "notes/01890000-0000-7000-8000-000000000011.json";
  const conversationsKey = "notes/01890000-0000-7000-8000-000000000012.json";
  await objects.put(historyKey, HISTORY_VIEW_MARKER);
  await objects.put(conversationsKey, CONVERSATIONS_VIEW_MARKER);
  const file = (key) => new TextDecoder().decode(objects.get(key).body);
  const env = { TEX_STORE: { idFromName: (name) => ({ name, toString: () => name }), get: () => ({ fetch: (request) => serveTexStore(stored, request) }) } };
  const page = (body) => ledgerView(env, { timeZone: "UTC" }, { kind: "group", owner: { chat: KEY }, about: { context: "band" } }, body).then((value) => JSON.stringify(value));
  const call = door(stored);
  const lab = async () => {
    const result = await texLabLedgerAction({ op: "read", owner: { chat: KEY }, chat: KEY, options: { before: Number.MAX_SAFE_INTEGER, limit: 50 } }, { accessToken: "cat_fake_developer_token_0000000000" }, { controlPlane: { texLabReach: async () => true }, ledgerOf: () => stored.ledger });
    return JSON.stringify(result);
  };
  // [reader, its whole output as text, what of after the join it must still show (null: a refusal)]
  const readers = [
    ["history file", async () => file(historyKey), AFTER_WORDS],
    ["conversations file", async () => file(conversationsKey), AFTER_WORDS],
    ["Tex page: history", () => page({ view: "raw" }), AFTER_WORDS],
    ["Tex page: conversations", () => page({ view: "conversations" }), AFTER_WORDS],
    ["Tex page: a conversation from before the join", () => page({ view: "conversation", thread: "t1" }), null],
    ["Tex page: a conversation after it", () => page({ view: "conversation", thread: "t2" }), AFTER_WORDS],
    ["Tex page: pages", () => page({ view: "pages" }), AFTER_WORDS],
    ["Tex page: records", async () => JSON.stringify(pageViews(() => sealedLedger(stored.ledger)).list("thinking", { chat: KEY })), AFTER_WORDS],
    ["Download as folders: ledger_read through the door", async () => (await call({ op: "ledger_read", chat: KEY, options: { after: 0, limit: 50 } })).text(), AFTER_WORDS],
    ["tex_lab_ledger", lab, AFTER_WORDS],
  ];
  for (const [name, read, after] of readers) {
    await t.test(name, async () => {
      const out = await read();
      assert.doesNotMatch(out, PLANTED, "nothing said before the join");
      assert.equal(out.includes(WHO) || out.includes("8".repeat(64)), false, "no plain hash of a number");
      if (after !== null) assert.match(out, after, "what was said after the join still shows");
    });
  }
  for (const op of ["desk", "ledger_oldest", "rounds_get", "warm_get", "frozen_get"]) {
    await t.test(`the door refuses ${op}`, async () => {
      const answer = await call({ op, chat: KEY, key: "k", step: "fd" });
      assert.equal(answer.status, 422);
      assert.doesNotMatch(await answer.text(), PLANTED);
    });
  }
  await t.test("tex_lab_ledger gives a count of what it left out, never its words", async () => {
    const value = JSON.parse(await lab()).structuredContent.value;
    assert.equal(value.sealed, 5, "the two pre-join texts, the reply, the page write and the day");
    assert.equal(value.entries.some((entry) => PLANTED.test(JSON.stringify(entry))), false);
  });
});
