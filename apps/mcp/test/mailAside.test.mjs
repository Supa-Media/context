/**
 * Whole threads put aside for one person, whoever they wait on: archived until somebody writes, or off until a time
 * (`src/workspaceStore/mailRows/later.js`), from the page and from a connected assistant. Made-up mail only.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `l.who = ?` dropped from `asideThreads` → "for its reader alone";
 *  2. `t.last_at <= l.at` dropped there → "back once somebody writes";
 *  3. `ctx.sees(row)` dropped from `putThreadsAside` → "attack";
 *  4. `ctx.withAsides` always true in `serveMailRowAsk` → "for its reader alone" and "assistant do it";
 *  5. `t.archived IS NOT NULL` made false in `LIVE` → "a long reminder";
 *  6. `shown` left out of `setAside` → "landed after the page was drawn";
 *  7. `unseen` always true in `putThreadsAside` → "own reply";
 *  8. `NOT IN` a live row in place of `IN` an ended one in `setAside` → "being read again".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { mailArchive, mailBringBack, mailLater } from "../../../packages/sdk/operations.js";
import { setAside } from "../src/workspaceStore/mailRows/later.js";
import { MAIL_ROW_OPS, serveMailRows, workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { serveMailRowAsk } from "../src/workspaceStore/mailRows/reads.js";
import { mailSeen } from "../src/workspaceStore/mailRows/seen.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";
import { line, note, workspace } from "./mailRowsFixture.mjs";
import { seedSeats } from "./orgSeats.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ADA = { userId: "acct-ada", handles: ["@ada"], audience: "member" };
const LEE = { userId: "acct-lee", handles: ["@lee"], audience: "member" };
const seat = (id, kind, actor, parent) => ({ id, kind, actor, parent, title: `Job ${id}`, areas: [], path: `organization/positions/${id}.md` });
const SEATS = [seat("pos-1", "human", "acct-ada", null), seat("pos-2", "bot", "planner", "pos-1"), seat("pos-3", "human", "acct-lee", "pos-1")];
const everything = { sees: () => true, clearance: "team" };
const CHAT = "pos-1--pos-2";
const MAIL = `inbox/mail/direct/${CHAT}.md`;
const NOTE = "0199a000-0000-7000-8000-000000000001";
const OK = { served: true, ok: true };
const no = (error) => ({ served: true, ok: false, error });

/** Ada asked for the tent, was asked about colours, and was told news nobody owes anything in. */
async function office() {
  const now = Date.now();
  const at = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const lines = [
    line(at(30), "@ada", "role:pos-2", "[topic: Tent] Which one?", { kind: "ask" }),
    line(at(20), "planner", "role:pos-1", "[topic: Colours] Red or blue?", { kind: "ask" }),
    line(at(10), "planner", "role:pos-1", "[topic: News] It rained."),
  ];
  const space = workspace({ now });
  seedSeats(space.sql, SEATS);
  await space.make(NOTE, MAIL, note(lines));
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on", CONTEXT_FOUR_MESSAGES: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, areaRoutines: { bots: { cards: () => [] } } };
  const told = [];
  mailRows.changes.listen((change) => told.push(change));
  mailSeen(space.sql, { now: () => now }).mark(ADA.userId, "", now);
  const read = (fields, when = now + 1, { who = ADA, page = true } = {}) => serveMailRowAsk(store, { ...who, ...fields, page }, everything, { now: when, leftFirst: true });
  const topics = (closed, when, options) => read({ ask: "threads", chat: CHAT, closed }, when, options);
  const names = (answer) => answer.threads.map((each) => each.topic);
  const ids = Object.fromEntries(topics(false).threads.map((each) => [each.topic, each.thread]));
  return {
    store, sql: space.sql, told, now, ids, asked: at(30), colours: at(20), read, topics,
    open: (when, options) => names(topics(false, when, options)),
    done: (when, options) => names(topics(true, when, options)),
    row: (when, options) => read({ ask: "chats", view: "inbox" }, when, options).chats.find((each) => each.chat === CHAT),
    later: (fields, who = ADA, judge = everything) => serveMailRows(store, MAIL_ROW_OPS.LATER, { ...who, ...fields }, judge),
    write: async (from, to, text, kind) => ((space.clock.now = Date.now() + 1_000), await space.put(NOTE, note([...lines, line(new Date(Date.now() + 5).toISOString(), from, to, text, kind)]))),
  };
}

test("an archived topic goes to Done for its reader alone, and stays open for everybody else", async () => {
  const w = await office();
  assert.deepEqual([w.open(), w.done(), w.topics(false).closed_count], [["News", "Colours", "Tent"], [], 0]);
  assert.deepEqual(w.later({ threads: [w.ids.Tent], until: "reply" }), OK);
  assert.deepEqual([w.open(), w.done(), w.topics(false).closed_count], [["News", "Colours"], ["Tent"], 1]);
  const [tent] = w.topics(true).threads;
  assert.deepEqual([tent.archived, tent.state, tent.unread, tent.waiting_on !== null], [true, "waiting", false, true], "whoever owes it still owes it");
  assert.deepEqual([w.open(undefined, { who: LEE }), w.done(undefined, { who: LEE })], [["News", "Colours", "Tent"], []], "somebody else's list");
  assert.deepEqual(w.open(undefined, { page: false }), ["News", "Colours", "Tent"], "a bot's list");
  assert.equal(w.topics(false, undefined, { page: false }).closed_count, 0);
  assert.ok(w.told.some((change) => change.what === "seen" && change.person === ADA.userId), "their other devices read it again");
  assert.deepEqual(w.later({ threads: [w.ids.Tent], until: null }), OK);
  assert.deepEqual([w.open(), w.done(), w.topics(false).closed_count], [["News", "Colours", "Tent"], [], 0]);
});

test("an archived topic is back once somebody writes in it", async () => {
  const w = await office();
  w.later({ threads: [w.ids.Tent], until: "reply" });
  await w.write("planner", "role:pos-1", "The green one.", { re: w.asked });
  const when = Date.now() + 10;
  assert.deepEqual([w.open(when).includes("Tent"), w.done(when)], [true, []]);
  assert.equal(w.topics(false, when).threads.find((each) => each.topic === "Tent").unread, true);
});

test("archiving a question that waits on them leaves it in Needs you, and Later takes it out until its time", async () => {
  const w = await office();
  const asks = (when) => w.read({ ask: "asks" }, when);
  assert.equal(asks().counts.you, 1);
  w.later({ threads: [w.ids.Colours], until: "reply" });
  assert.deepEqual([asks().counts.you, asks().later, w.row().waiting_on_you], [1, undefined, 1]);
  const until = w.now + HOUR;
  w.later({ threads: [w.ids.Colours], until });
  assert.deepEqual([asks().counts.you, asks().later[0].back_at, w.row().waiting_on_you, w.done()], [0, until, 0, []], "a time in place of the archive");
  assert.equal(asks(until).counts.you, 1);
  // Brought back from Needs you, by the ask, it is back in the chat too.
  w.later({ asks: [asks().later[0].ask], until: null });
  assert.deepEqual([asks().counts.you, w.topics(false).threads.find((each) => each.topic === "Colours").back_at], [1, undefined]);
  // Put off there, by the ask, and brought back from its row.
  w.later({ asks: [asks().you[0].ask], until });
  assert.equal(w.topics(false).threads.find((each) => each.topic === "Colours").back_at, until);
  w.later({ threads: [w.ids.Colours], until: null });
  assert.equal(asks().counts.you, 1);
});

test("one put off stays in Open, whoever it waits on, and is new when its time comes until it is read", async () => {
  const w = await office();
  const until = w.now + 3 * DAY;
  // News is quiet, so without a reminder it is done after a day.
  assert.deepEqual([w.open(w.now + 2 * DAY).includes("News"), w.done(w.now + 2 * DAY)], [false, ["News"]]);
  assert.deepEqual(w.later({ threads: [w.ids.News, w.ids.Tent], until }), OK);
  const of = (topic, when) => w.topics(false, when).threads.find((each) => each.topic === topic);
  assert.deepEqual([of("Tent").back_at, of("Tent").unread], [until, false]);
  assert.deepEqual([w.done(w.now + 2 * DAY), w.topics(false, w.now + 2 * DAY).closed_count, of("News", w.now + 2 * DAY).state !== "closed"], [[], 0, true]);
  assert.deepEqual([w.row(until - 1).unread_count, w.row(until).unread_count], [0, 2]);
  assert.deepEqual([of("News", until).back_at, of("News", until).unread, of("Tent", until).unread], [undefined, true, true]);
  mailSeen(w.sql, { now: () => until + 1 }).mark(ADA.userId, w.ids.News, until + 1);
  assert.deepEqual([w.row(until + 2).unread_count, w.done(until + 2)], [1, ["News"]]);
  mailSeen(w.sql, { now: () => until + 3 }).mark(ADA.userId, "", until + 3);
  assert.equal(w.row(until + 4).unread_count, 0);
});

test("an archived topic is in no unread number, and searching done topics finds it", async () => {
  const w = await office();
  mailSeen(w.sql).unread(ADA.userId, w.ids.Tent);
  assert.equal(w.row().unread_count, 1);
  w.later({ threads: [w.ids.Tent], until: "reply" });
  assert.equal(w.row().unread_count, 0);
  const find = (closed) => w.read({ ask: "threads", chat: CHAT, closed, q: "which" }).threads.map((each) => each.topic);
  assert.deepEqual([find(true), find(false)], [["Tent"], []]);
});

test("the next act keeps the other archived ones, and a reminder not read yet", async () => {
  const w = await office();
  setAside(w.sql, ADA.userId, [{ id: w.ids.News, last_at: 0 }], w.now + 5, w.now + 1);
  setAside(w.sql, ADA.userId, [{ id: w.ids.Tent, last_at: 0 }], "reply", w.now + 1);
  w.later({ threads: [w.ids.Colours], until: "reply" });
  w.later({ asks: [w.read({ ask: "asks" }).you[0].ask], until: Date.now() + HOUR });
  assert.equal(w.row(w.now + 50).unread_count, 1);
  assert.deepEqual(w.done(w.now + 50), ["Tent"]);
});

test("a message that landed after the page was drawn is not archived with what was on it", async () => {
  const w = await office();
  const at = Object.fromEntries(w.topics(false).threads.map((each) => [each.topic, each.last_at]));
  assert.deepEqual(w.later({ threads: [w.ids.Colours, w.ids.News], until: "reply", shown: [at.Colours - 1, at.News] }), OK);
  assert.deepEqual([w.open().includes("Colours"), w.done()], [true, ["News"]]);
});

test("the reader's own reply, not on the page's row yet, does not keep a topic from being archived", async () => {
  const w = await office();
  const drawn = w.topics(false).threads.find((each) => each.topic === "Colours").last_at;
  await w.write("@ada", "planner", "Red, please.", { re: w.colours });
  assert.ok(w.topics(false, Date.now() + 10).threads.find((each) => each.topic === "Colours").last_at > drawn);
  assert.deepEqual(w.later({ threads: [w.ids.Colours], until: "reply", shown: [drawn] }), OK);
  assert.deepEqual(w.done(Date.now() + 10), ["Colours"]);
});

test("what is put aside outlasts the rows being read again", async () => {
  const w = await office();
  w.later({ threads: [w.ids.Tent], until: "reply" });
  const [tent] = w.sql.exec("SELECT * FROM ws_mail_threads WHERE id = ?", w.ids.Tent).toArray();
  w.sql.exec("DELETE FROM ws_mail_threads WHERE id = ?", w.ids.Tent);
  w.later({ threads: [w.ids.News], until: "reply" });
  w.sql.exec(`INSERT INTO ws_mail_threads (${Object.keys(tent).join(", ")}) VALUES (${Object.keys(tent).map(() => "?").join(", ")})`, ...Object.values(tent));
  assert.deepEqual(w.done(), ["News", "Tent"]);
});

test("a long reminder outlives its topic being moved to an archive note, and an end by somebody ends it", async () => {
  const w = await office();
  const until = w.now + 30 * DAY;
  w.later({ threads: [w.ids.News, w.ids.Tent], until });
  // As the tidy job leaves a quiet thread's row.
  w.sql.exec("UPDATE ws_mail_threads SET state = 'closed', closed_by = NULL, archived = ? WHERE id = ?", NOTE, w.ids.News);
  w.sql.exec("UPDATE ws_mail_threads SET state = 'closed', closed_by = '@ada' WHERE id = ?", w.ids.Tent);
  w.later({ threads: [w.ids.Colours], until: "reply" });
  const of = (when) => w.topics(false, when).threads.map((each) => [each.topic, each.state, each.back_at, each.unread]);
  assert.deepEqual(of(w.now + 20 * DAY), [["News", "open", until, false]]);
  assert.deepEqual(of(until), [["News", "open", undefined, true]]);
  const { thread } = w.read({ ask: "thread", thread: w.ids.News }, until);
  assert.deepEqual([thread.ends, thread.may_close], [null, false], "nothing is left to end where it was moved to");
  assert.equal(w.row(until).unread_count, 1);
  assert.equal(w.topics(false, until).closed_count, w.done(until).length);
});

test("the page is told when the first one put off is back, in a chat it may not have opened", async () => {
  const w = await office();
  const backIn = (when) => w.read({ ask: "asks" }, when).backIn;
  assert.equal(backIn(), undefined);
  w.later({ threads: [w.ids.Tent], until: w.now + 2 * HOUR });
  w.later({ threads: [w.ids.News], until: w.now + HOUR });
  w.later({ threads: [w.ids.Colours], until: "reply" });
  assert.deepEqual([backIn(w.now + 10), backIn(w.now + HOUR), backIn(w.now + 2 * HOUR)], [HOUR - 10, HOUR, undefined]);
});

test("attack: only an open thread they may see is put aside, all or none, in the shape agreed", async () => {
  const w = await office();
  const threads = [w.ids.Tent];
  const until = w.now + HOUR;
  const blind = { ...everything, sees: () => false };
  for (const judge of [blind]) for (const to of ["reply", until, null]) assert.deepEqual(w.later({ threads, until: to }, ADA, judge), no("not_found"));
  assert.deepEqual(w.later({ threads: [...threads, `${NOTE}:t_zzzz`], until: "reply" }), no("not_found"));
  assert.deepEqual(w.later({ threads, until: "reply" }, { ...ADA, audience: "guest" }), no("invalid"));
  assert.deepEqual(w.later({ threads, until: "reply" }, { audience: "member" }), no("invalid"));
  for (const fields of [{}, { threads }, { threads, asks: ["ob-1"], until }, { threads, until: "soon" }, { threads, until: w.now - 1 }, { threads, until: 8.64e15 }, { threads: [], until }, { threads: [4], until }, { threads: Array(51).fill(threads[0]), until }, { threads, until, shown: [] }, { threads, until, shown: ["1"] }, { threads, until, shown: 1 }]) assert.deepEqual(w.later(fields), no("invalid"), JSON.stringify(fields).slice(0, 80));
  assert.equal(w.sql.exec("SELECT * FROM ws_mail_later").toArray().length, 0);
});

test("the page and a person's assistant do it for that person; whose it is is never in the body", async () => {
  const w = await actWorld();
  const id = await w.put(MAIL, mailNote("Mail", [{ at: new Date(Date.now() - 60_000).toISOString(), from: "atlas", to: "role:pos-1", text: "[topic: Lamp] Which lamp?", mailKind: "ask" }]));
  const short = w.lines(MAIL)[0].thread;
  const thread = `${id}:${short}`;
  const state = async (who) => (({ archived, back_at }) => [archived === true, back_at !== undefined])((await w.page(who, { ask: "thread", thread })).thread);
  const act = mailArchive.request({ threads: [thread] });
  for (const body of [{ later: { ...act.later, userId: "ukim" } }, { ...act, who: "ukim" }, { later: { threads: thread, until: "reply" } }]) assert.equal((await w.act("nora", body)).status, 400, JSON.stringify(body));
  assert.equal((await w.act("noraAi", act)).status, 403);
  assert.equal((await w.act("nora", { later: { threads: [`${id}:t_zzzz`], until: "reply" } })).status, 404);
  assert.deepEqual(await w.act("nora", act), { status: 200, ok: true });
  assert.deepEqual([await state("nora"), await state("kim")], [[true, false], [false, false]]);
  // An assistant of the same person's lists it as before, as a bot does.
  const listed = JSON.stringify(await w.tool("noraAi", "fetch", { id: MAIL, args: { mail: "threads" } }));
  assert.ok(listed.includes(`${short} Lamp (waiting`), listed.slice(0, 300));
  const tool = async (args) => await w.tool("noraAi", "manage", { action: "mail_pins", args });
  // The app's call and an agent's are the SDK's own, and reach the same row.
  const sdk = async (operation, input) => { const { name, arguments: args } = operation.mcp({ note: MAIL, thread: short, ...input }); return await w.tool("noraAi", name, args); };
  assert.deepEqual(JSON.parse((await sdk(mailBringBack)).text), { note: MAIL, thread: short, archived: false });
  assert.deepEqual(await state("nora"), [false, false]);
  const at = Date.now() + HOUR;
  const until = new Date(at).toISOString();
  assert.deepEqual(await w.act("nora", mailLater.request({ threads: [thread], until: at })), { status: 200, ok: true });
  assert.deepEqual(await state("nora"), [false, true]);
  assert.deepEqual(await w.act("nora", mailBringBack.request({ threads: [thread] })), { status: 200, ok: true });
  assert.deepEqual(await state("nora"), [false, false]);
  assert.deepEqual(JSON.parse((await sdk(mailLater, { until: at })).text), { note: MAIL, thread: short, until });
  assert.deepEqual(await state("nora"), [false, true]);
  assert.deepEqual(JSON.parse((await sdk(mailArchive)).text), { note: MAIL, thread: short, archived: true });
  for (const args of [{ op: "archive" }, { op: "archive", note: MAIL, thread: short, until }, { op: "later", note: MAIL, thread: short }, { op: "later", note: MAIL, thread: short, until: "2027-01-02T09:00:00" }, { op: "archive", note: MAIL, thread: "t_0000" }, { op: "mute", note: MAIL, thread: short, until }]) assert.equal((await tool(args)).isError, true, JSON.stringify(args));
  assert.deepEqual(await state("nora"), [true, false], "nothing refused changed it");
});
