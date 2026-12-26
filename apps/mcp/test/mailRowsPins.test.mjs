// "Your people" and the chats a person pinned, as the workspace object answers them (SUPA-292): `mailRows/yourPeople.js`,
// `mailRows/pins.js`, `serveMailPins` in `reads.js` and the page's list (`chats.js`). Made-up people and mail only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `held` answering true in `yourPeople.js` → "a vacant or Tex position" fails.
//  2. the directs' loop moved last → "someone who is two of these" fails.
//  3. `byId.has(parent)` dropped → "nobody above" fails.
//  4. `WHERE who = ?` dropped from `keptBy` → "attack: one person's pins" fails.
//     and so does `who = ? AND` dropped from the delete in `unpin`.
//  5. `rowOfChat(...) !== null` dropped from `chatMeant` → "attack: a chat they can't open" fails.
//  6. `isShown` dropped from `rowOfChat` → the same case fails.
//  7. `chatNamed` dropped from `pinnedChats` → "a pin follows its chat" fails.
//  8. `pinnedRows` answering only the rows already made → "a pinned chat is told whole" fails.
//  9. the audience check dropped from `serveMailPins` → "attack: a guest" fails.
// 10. `theirs.has(...)` made always true in `live.js` → `mailRowsLive.test.mjs` "a pin is told only to" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { seedSeats } from "./orgSeats.mjs";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { MAX_PINS } from "../src/workspaceStore/mailRows/pins.js";
import { dropMailRows, ensureMailRows } from "../src/workspaceStore/mailRows/schema.js";
import { MAIL_ROW_OPS, serveMailRows, workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { yourPeople } from "../src/workspaceStore/mailRows/yourPeople.js";

const ME = "acct-reader-01";
const seat = (id, actor, parent, more = {}) => ({ id, kind: "bot", actor, parent, title: `Job ${id}`, areas: [], path: `organization/positions/${id}.md`, ...more });
/** Ada is pos-4: Rhea above her, Theo beside her, Planner and Scribe under her, and Mapper under Theo. */
const SEATS = [
  seat("pos-1", "acct-rhea", null, { kind: "human", handle: "@rhea" }),
  seat("pos-4", ME, "pos-1", { kind: "human", handle: "@ada" }),
  seat("pos-5", "acct-theo", "pos-1", { kind: "human", handle: "@theo" }),
  seat("pos-6", "planner", "pos-4"),
  seat("pos-7", "scribe", "pos-4"),
  seat("pos-8", "mapper", "pos-5"),
];
const idOf = (n) => `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const everything = { sees: () => true, clearance: "team" };
const without = (...hidden) => ({ ...everything, sees: (row) => !hidden.includes(row?.path) });

async function office(notes = {}, seats = SEATS) {
  const space = workspace();
  seedSeats(space.sql, seats);
  let n = 0;
  const make = async (path, text) => await space.make(idOf((n += 1)), path, text);
  for (const [path, text] of Object.entries(notes)) await make(path, text);
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, facts: workspaceFacts(space.sql, space.objects), areaRoutines: { bots: { cards: () => [] } } };
  const told = [];
  mailRows.changes.listen((change) => told.push(change));
  const as = { userId: ME, handles: ["@ada"], audience: "member" };
  const serve = (op, fields, judge = everything) => serveMailRows(store, op, { ...as, ...fields }, judge);
  const pins = (op, chat, over = {}, judge) => serve(MAIL_ROW_OPS.PIN, { op, ...(chat === undefined ? {} : { chat }), ...over }, judge);
  const chats = (view = "inbox", over = {}, judge) => serve(MAIL_ROW_OPS.ASK, { ask: "chats", view, ...over }, judge);
  return { space, store, told, make, pins, chats };
}
const keys = (rows) => rows.map((row) => row.chat);
const sections = (answer) => Object.fromEntries(answer.chats.map((row) => [row.with[0].id, row.section]));
const who = (seats, mine) => Object.fromEntries([...yourPeople(seats, new Set(mine), new Set(seats.filter((each) => mine.includes(each.parent) && !mine.includes(each.id)).map((each) => each.id)))].map(([id, { section }]) => [id, section]));

test("a person's list names their boss, their peers and their directs, with mail or none", async () => {
  const w = await office({ "inbox/mail/direct/pos-4--pos-5.md": note([line(at(1), "@theo", "role:pos-4", "[topic: Fair] Coming?", { kind: "ask" })]) });
  assert.deepEqual(sections(w.chats()), { "pos-1": "bosses", "pos-5": "peers", "pos-6": "directs", "pos-7": "directs" });
  const rhea = w.chats().chats.find((row) => row.section === "bosses");
  assert.deepEqual([rhea.last_at, rhea.with[0].name, rhea.with[0].seat], [null, "@rhea", "Job pos-1"]);
  assert.deepEqual(sections(w.chats("inbox", {}, without("organization/positions/pos-1.md"))), { "pos-5": "peers", "pos-6": "directs", "pos-7": "directs" }, "attack: a boss whose position is hidden is not said");
  assert.ok(!JSON.stringify(w.chats()).includes("acct-"), "no account id is said");
});

test("a vacant or Tex position is nobody's boss or peer, and the one above it is", () => {
  const seats = [seat("a", "top", null), seat("b", null, "a"), seat("c", "me", "b"), seat("d", "side", "b"), seat("e", null, "b"), seat("f", "me", "b", { tex: true })];
  assert.deepEqual(who(seats, ["c"]), { a: "bosses", d: "peers" });
});

test("someone who is two of these is the closer one, and two positions of one person make one list", () => {
  // `me` holds b and d; a is above both, c is under b and beside d.
  const seats = [seat("a", "top", null), seat("b", "me", "a"), seat("c", "kid", "b"), seat("d", "me", "b"), seat("e", "side", "a")];
  assert.deepEqual(who(seats, ["b", "d"]), { c: "directs", a: "bosses", e: "peers" });
});

test("two positions with nobody above them are not peers, and a chart that loops ends", () => {
  assert.deepEqual(who([seat("a", "me", null), seat("b", "other", null)], ["a"]), {});
  assert.deepEqual(who([seat("a", "me", "b"), seat("b", null, "c"), seat("c", null, "b")], ["a"]), {});
});

test("a pinned chat is told whole on the first page, in the order pinned, from either view and with no mail yet", async () => {
  const w = await office({ "inbox/mail/direct/pos-5--pos-8.md": note([line(at(1), "mapper", "role:pos-5", "[topic: Maps] Drawn.")]) });
  assert.deepEqual(w.chats().pinned, []);
  for (const chat of ["pos-5--pos-8", "pos-4--pos-6"]) assert.equal(w.pins("pin", chat).ok, true);
  const { pinned } = w.chats();
  assert.deepEqual(keys(pinned), ["pos-5--pos-8", "pos-4--pos-6"]);
  assert.deepEqual([pinned[0].section, pinned[0].with.length, pinned[1].section, pinned[1].last_at], ["others", 2, "directs", null]);
  assert.deepEqual(Object.keys(pinned[0]).sort(), Object.keys(w.chats("team").chats[0]).sort());
  assert.equal(w.chats("team").pinned, undefined, "told once, with the Inbox");
});

test("a chat is pinned by its position, a handle, a bot's name or a mail note's path, once", async () => {
  const path = "inbox/mail/direct/pos-4--pos-5.md";
  const w = await office({ [path]: note([line(at(1), "@theo", "role:pos-4", "[topic: Fair] Coming?")]) });
  for (const [said, chat] of [["pos-6", "pos-4--pos-6"], ["role:pos-7", "pos-4--pos-7"], ["@rhea", "pos-1--pos-4"], ["scribe", "pos-4--pos-7"], [path, "pos-4--pos-5"], ["@theo", "pos-4--pos-5"]]) {
    assert.ok(keys(w.pins("pin", said).pinned).includes(chat), said);
  }
  assert.deepEqual(keys(w.pins("list").pinned), ["pos-4--pos-6", "pos-4--pos-7", "pos-1--pos-4", "pos-4--pos-5"]);
  assert.deepEqual(keys(w.pins("unpin", "@rhea").pinned), ["pos-4--pos-6", "pos-4--pos-7", "pos-4--pos-5"]);
  assert.deepEqual(w.told, Array(5).fill({ what: "pins", person: ME }), "a pin already there changes nothing");
});

test("attack: one person's pins are never another's, whatever the request says", async () => {
  // A chat both can open, so only whose pin it is keeps it from the other.
  const w = await office({ "inbox/mail/direct/pos-4--pos-5.md": note([line(at(1), "@theo", "role:pos-4", "[topic: Fair] Coming?")]) });
  w.pins("pin", "pos-4--pos-5");
  const theo = { userId: "acct-theo", handles: ["@theo"] };
  assert.ok(keys(w.chats("inbox", theo).chats).includes("pos-4--pos-5"));
  for (const over of [theo, { ...theo, who: ME, person: ME }]) {
    assert.deepEqual(w.pins("list", undefined, over).pinned, []);
    assert.deepEqual(w.chats("inbox", over).pinned, []);
  }
  w.pins("pin", "pos-4--pos-5", theo);
  w.pins("unpin", "pos-4--pos-5", theo);
  assert.deepEqual(keys(w.pins("list").pinned), ["pos-4--pos-5"], "nor taken off by another");
});

test("attack: a guest, and a caller who is nobody, keep and read no pins", async () => {
  const w = await office();
  for (const over of [{ audience: "guest" }, { audience: undefined }, { userId: undefined }]) assert.deepEqual(w.pins("pin", "pos-6", over), { served: true, ok: false, error: "invalid" });
  assert.deepEqual(w.pins("pin", "pos-6", {}, { sees: () => true, clearance: null }), { served: true, ok: false, error: "invalid" });
  assert.equal(w.space.sql.exec("SELECT * FROM ws_mail_pins").toArray().length, 0);
});

test("attack: a chat they can't open answers as one that isn't there, and a pin of one is kept but not told", async () => {
  const path = "inbox/mail/direct/pos-5--pos-8.md";
  const w = await office({ [path]: note([line(at(1), "mapper", "role:pos-5", "[topic: Maps] Drawn.")]) });
  const gone = { served: true, ok: false, error: "not_found" };
  for (const said of ["pos-5--pos-8", path]) assert.deepEqual(w.pins("pin", said, {}, without(path)), gone, said);
  for (const said of ["pos-1", "pos-1--pos-4", "@rhea"]) assert.deepEqual(w.pins("pin", said, {}, without("organization/positions/pos-1.md")), gone, said);
  for (const said of ["pos-99", "pos-1--pos-5", "nobody", "a/b.md"]) assert.deepEqual(w.pins("pin", said), gone, said);
  w.pins("pin", "pos-5--pos-8");
  const hidden = w.chats("inbox", {}, without(path));
  assert.deepEqual(hidden.pinned, []);
  assert.ok(!JSON.stringify(hidden).includes("Maps"));
  assert.deepEqual(keys(w.chats().pinned), ["pos-5--pos-8"], "and back when their access is");
  assert.deepEqual(w.pins("unpin", "pos-5--pos-8", {}, without(path)).pinned, [], "one hidden can still be taken off");
  assert.deepEqual(w.chats().pinned, []);
});

test("a pin follows its chat when the chart renames it, and comes off by today's name", async () => {
  const w = await office({ "inbox/mail/direct/bot-gardener--bot-mapper.md": note([line(at(1), "gardener", "mapper", "[topic: Beds] Dug.")]) });
  const [before] = keys(w.chats("team").chats);
  assert.deepEqual(keys(w.pins("pin", before).pinned), [before]);
  seedSeats(w.space.sql, [...SEATS, seat("pos-9", "gardener", "pos-4")]);
  const [today] = keys(w.chats("team").chats);
  assert.deepEqual([today, today === before], ["pos-8--pos-9", false]);
  assert.deepEqual(keys(w.chats().pinned), [today]);
  assert.deepEqual(keys(w.pins("pin", today).pinned), [today], "and is not pinned twice");
  assert.deepEqual(w.pins("unpin", today).pinned, []);
});

test("fifty chats at most, and an ask out of shape changes nothing", async () => {
  const w = await office();
  for (let n = 0; n < MAX_PINS; n += 1) w.space.sql.exec("INSERT INTO ws_mail_pins (who, chat, place) VALUES (?, ?, ?)", ME, `x${n}`, n);
  assert.deepEqual(w.pins("pin", "pos-6"), { served: true, ok: false, error: "full" });
  w.pins("unpin", "x3");
  assert.deepEqual(keys(w.pins("pin", "pos-6").pinned), ["pos-4--pos-6"]);
  for (const [op, chat] of [["pin"], ["unpin", ""], ["list", "pos-6"], ["clear"], ["pin", 4]]) assert.equal(w.pins(op, chat).error, "invalid", `${op} ${chat}`);
  assert.equal(w.pins("pin", "x".repeat(600)).ok, false);
});

test("pins are kept when the rows are made again from the notes", async () => {
  const w = await office();
  w.pins("pin", "pos-6");
  dropMailRows(w.space.sql);
  assert.deepEqual(w.space.sql.exec("SELECT who, chat FROM ws_mail_pins").toArray().map((row) => ({ ...row })), [{ who: ME, chat: "pos-4--pos-6" }]);
});

test("a chat put in a section is in one place: moved from the pins, between sections and back, last each time", async () => {
  const w = await office();
  const places = () => w.chats().pinned.map((row) => [row.chat, row.filed]);
  for (const [chat, section] of [["pos-6"], ["pos-7", "Design crew"], ["pos-5", "  design \n CREW "], ["pos-1", "Money"]]) assert.equal(w.pins("pin", chat, { section }).ok, true);
  assert.deepEqual(places(), [["pos-4--pos-6", undefined], ["pos-4--pos-7", "Design crew"], ["pos-4--pos-5", "Design crew"], ["pos-1--pos-4", "Money"]]);
  w.pins("pin", "pos-7", { section: "Money" });
  w.pins("pin", "pos-5");
  assert.deepEqual(places(), [["pos-4--pos-6", undefined], ["pos-1--pos-4", "Money"], ["pos-4--pos-7", "Money"], ["pos-4--pos-5", undefined]]);
  const told = w.told.length;
  w.pins("pin", "pos-7", { section: "money" });
  assert.equal(w.told.length, told, "already there");
  w.pins("unpin", "pos-7");
  w.pins("unpin", "pos-1");
  assert.deepEqual(places(), [["pos-4--pos-6", undefined], ["pos-4--pos-5", undefined]], "a section with nothing in it is gone");
});

test("attack: a section's name is one short line, only pin takes one, and it is never another person's", async () => {
  const w = await office();
  for (const section of ["", "  ", "\u202e", "x".repeat(41), 7, null, {}]) assert.equal(w.pins("pin", "pos-6", { section }).error, "invalid", JSON.stringify(section));
  assert.equal(w.pins("unpin", "pos-6", { section: "Money" }).error, "invalid");
  assert.equal(w.pins("list", undefined, { section: "Money" }).error, "invalid");
  w.pins("pin", "pos-5", { section: `a\u202eb${"y".repeat(37)}` });
  assert.equal(w.chats().pinned[0].filed, `a b${"y".repeat(37)}`);
  const theo = { userId: "acct-theo", handles: ["@theo"] };
  assert.deepEqual(w.chats("inbox", theo).pinned, []);
  w.pins("pin", "pos-4", { ...theo, section: "MONEY" });
  assert.deepEqual([w.chats("inbox", theo).pinned[0].filed, w.chats().pinned.length], ["MONEY", 1]);
});

test("pins kept before there were sections are pins still", async () => {
  const w = await office();
  dropMailRows(w.space.sql);
  w.space.sql.exec("DROP TABLE ws_mail_pins");
  w.space.sql.exec("CREATE TABLE ws_mail_pins (who TEXT NOT NULL, chat TEXT NOT NULL, place INTEGER NOT NULL, PRIMARY KEY (who, chat)) WITHOUT ROWID");
  w.space.sql.exec("INSERT INTO ws_mail_pins (who, chat, place) VALUES (?, 'pos-4--pos-6', 1)", ME);
  ensureMailRows(w.space.sql);
  assert.deepEqual(w.chats().pinned.map((row) => [row.chat, row.filed]), [["pos-4--pos-6", undefined]]);
  assert.equal(w.pins("pin", "pos-6", { section: "Money" }).pinned[0].filed, "Money");
});
