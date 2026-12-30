// Asks a person puts off and gets back (`src/workspaceStore/mailRows/later.js`, `{ later }` in `src/live/mailActRoute.js`,
// `manage asks` op later in `src/tools/asks.js`), through the gateway's own session and a real workspace object.
// Made-up mail only.
//
// Sabotage, each applied, run, seen to fail the named case, and reverted:
//  1. `who = ?` dropped from `putOff` → "for that person alone" fails.
//  2. the `mine.has` check dropped from `putAsksOff` → "attack: only what waits on them" fails.
//  3. `until > ?` dropped from `putOff` → "comes back by itself" fails.
//  4. `each.at <= put.at` made always true in `apart` → "asked again" fails.
//  5. `whole.whole` left out of `apart` → "the reader's other one" fails.
import assert from "node:assert/strict";
import { test } from "node:test";

import { LATER_MOST_MS, setLater } from "../src/workspaceStore/mailRows/later.js";
import { MAIL_ROW_OPS, serveMailRows, workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { askCounts, serveMailRowAsk } from "../src/workspaceStore/mailRows/reads.js";
import { dropMailRows } from "../src/workspaceStore/mailRows/schema.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { seedSeats } from "./orgSeats.mjs";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const ADA = { userId: "acct-ada", handles: ["@ada"], audience: "member" };
const LEE = { userId: "acct-lee", handles: ["@lee"], audience: "member" };
const seat = (id, kind, actor, parent) => ({ id, kind, actor, parent, title: `Job ${id}`, areas: [], path: `organization/positions/${id}.md` });
const SEATS = [seat("pos-1", "human", "acct-ada", null), seat("pos-2", "bot", "planner", "pos-1"), seat("pos-3", "human", "acct-lee", "pos-1")];
const everything = { sees: () => true, clearance: "team" };
const MAIL = "inbox/mail/direct/pos-1--pos-2.md";
const ASKED = [line(at(1), "planner", "role:pos-1", "[topic: Colours] Red or blue?", { kind: "ask" }), line(at(2), "planner", "role:pos-1", "[topic: Tent] Which one?", { kind: "ask" })];

async function office() {
  const space = workspace();
  seedSeats(space.sql, SEATS);
  const noteId = "0199a000-0000-7000-8000-000000000001";
  await space.make(noteId, MAIL, note(ASKED));
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, areaRoutines: { bots: { cards: () => [] } } };
  const told = [];
  mailRows.changes.listen((change) => told.push(change));
  const now = Date.now();
  const page = (who = ADA, when = now, judge = everything) => serveMailRowAsk(store, { ...who, ask: "asks", page: true }, judge, { now: when, leftFirst: true });
  const later = (who, fields, judge = everything) => serveMailRows(store, MAIL_ROW_OPS.LATER, { ...who, ...fields }, judge);
  return { store, sql: space.sql, told, now, page, later };
}
const ids = (rows = []) => rows.map((row) => row.ask);
const OK = { served: true, ok: true };
const no = (error) => ({ served: true, ok: false, error });

test("an ask put off leaves what waits on them, for that person alone, and comes back by itself", async () => {
  const w = await office();
  const [first, second] = ids(w.page().you);
  assert.ok(first && second);
  assert.equal(w.page().later, undefined);
  const until = w.now + 3_600_000;
  assert.deepEqual(w.later(ADA, { asks: [first], until }), OK);
  const after = w.page(ADA, w.now + 1);
  assert.deepEqual([ids(after.you), ids(after.later), after.later[0].back_at, after.counts.you], [[second], [first], until, 1]);
  assert.equal(askCounts(w.store, everything, ADA, { now: w.now + 1 }).you, 1, "the live count is the page's");
  assert.ok(w.told.some((change) => change.what === "asks"), "their other devices count again");
  // An agent's list is not the page: the ask is still open, and it says so.
  assert.equal(serveMailRowAsk(w.store, { ...ADA, ask: "asks" }, everything, { now: w.now + 1 }).counts.you, 2);
  // Its chat stops saying it is their turn once both are put off, and says so again with the first one back.
  const chat = (when) => serveMailRowAsk(w.store, { ...ADA, ask: "chats", view: "inbox", page: true }, everything, { now: when, leftFirst: true }).chats[0];
  assert.deepEqual([chat(w.now + 1).waiting_on_you, chat(w.now + 1).waiting], [1, "you"]);
  setLater(w.sql, ADA.userId, [second], until + 1_000, w.now);
  assert.deepEqual([chat(w.now + 1).waiting_on_you, chat(w.now + 1).waiting, chat(until).waiting_on_you], [0, null, 1]);
  setLater(w.sql, ADA.userId, [second], null, w.now);
  const back = w.page(ADA, until);
  assert.deepEqual([ids(back.you).sort(), back.later, back.counts.you], [[first, second].sort(), undefined, 2]);
  // Somebody else's row for the very same ask is not this person's.
  setLater(w.sql, "acct-lee", [second], until, w.now);
  assert.deepEqual(ids(w.page(ADA, w.now + 1).you), [second]);
});

test("one is brought back early, and one asked again since is not covered", async () => {
  const w = await office();
  const [first] = ids(w.page().you);
  w.later(ADA, { asks: [first], until: w.now + 3_600_000 });
  assert.deepEqual(w.later(ADA, { asks: [first], until: null }), OK);
  assert.equal(w.page().counts.you, 2);
  setLater(w.sql, ADA.userId, [first], w.now + 3_600_000, Date.parse(at(0)));
  assert.equal(w.page().counts.you, 2, "asked again after it was put off");
});

test("attack: only what waits on them now is put off, and only by a member, in the shape agreed", async () => {
  const w = await office();
  const asks = ids(w.page().you);
  const until = w.now + 3_600_000;
  assert.deepEqual(w.later(LEE, { asks, until }), no("not_found"), "somebody else's asks");
  assert.deepEqual(w.later(ADA, { asks: [asks[0], "ob-999"], until }), no("not_found"), "one that is not there stops them all");
  assert.deepEqual(w.later(ADA, { asks, until }, { ...everything, sees: () => false }), no("not_found"), "a note they may not open");
  assert.deepEqual(w.later({ ...ADA, audience: "guest" }, { asks, until }), no("invalid"));
  assert.deepEqual(w.later({ audience: "member" }, { asks, until }), no("invalid"));
  for (const fields of [{ asks }, { asks, until: "soon" }, { asks, until: w.now - 1 }, { asks, until: w.now + LATER_MOST_MS + 86_400_000 }, { asks: [], until }, { asks: "ob-1", until }, { asks: [4], until }, { asks: Array(51).fill(asks[0]), until }]) assert.deepEqual(w.later(ADA, fields), no("invalid"), JSON.stringify(fields).slice(0, 80));
  assert.equal(w.sql.exec("SELECT * FROM ws_mail_later").toArray().length, 0);
});

test("one ask put off leaves the reader's other one in the same thread on their list", async () => {
  const w = await office();
  // Two of the reader's own in one topic, as when they hold both of the jobs it asks.
  const [thread] = w.sql.exec("SELECT note_id, id FROM ws_mail_threads WHERE topic = 'Tent'").toArray();
  obligations(w.sql);
  for (const id of ["one", "two"]) w.sql.exec("INSERT INTO ws_obligations (id, source, note_id, thread, position, owed_by, handled_by, opened_at) VALUES (?, 'mail', ?, ?, 'pos-1', 'pos-1', 'pos-1', ?)", id, thread.note_id, thread.id.slice(thread.note_id.length + 1), w.now - 1_000);
  const [first, second] = ids(w.page().you).filter((each) => each.startsWith("ob-"));
  const others = ids(w.page().you).filter((each) => !each.startsWith("ob-"));
  assert.ok(first && second);
  w.later(ADA, { asks: [first], until: w.now + 3_600_000 });
  const after = w.page(ADA, w.now + 1);
  assert.deepEqual([ids(after.you).sort(), ids(after.later)], [[second, ...others].sort(), [first]]);
  // Each keeps its own time, whatever is done to the other.
  const off = () => ids(w.page(ADA, w.now + 1).later).sort();
  w.later(ADA, { asks: [second], until: w.now + 7_200_000 });
  assert.deepEqual(off(), [first, second].sort());
  w.later(ADA, { asks: [first], until: null });
  assert.deepEqual(off(), [second]);
  // So does one that was put off with its whole topic.
  w.later(ADA, { threads: [thread.id], until: w.now + 7_200_000 });
  assert.deepEqual(off(), [first, second].sort());
  w.later(ADA, { asks: [first], until: null });
  assert.deepEqual(off(), [second]);
});

test("turning the rows off keeps what was put off", async () => {
  const w = await office();
  setLater(w.sql, ADA.userId, ["ob-1"], w.now + 1_000, w.now);
  dropMailRows(w.sql);
  assert.equal(w.sql.exec("SELECT * FROM ws_mail_later").toArray().length, 1);
});

test("the page and a person's assistant put one off; whose it is is never in the body", async () => {
  const w = await actWorld();
  const until = Date.now() + 3_600_000;
  const list = async (who) => await w.page(who, { ask: "asks" });
  const mine = async () => {
    const answer = await list("nora");
    return [ids(answer.you), ids(answer.later)];
  };
  await w.put(MAIL, mailNote("Founder and Builder", [{ at: new Date(Date.now() - 60_000).toISOString(), from: "atlas", to: "role:pos-1", text: "[topic: Lamp] Which lamp?", mailKind: "ask" }]));
  const [[ask] = []] = await mine();
  assert.ok(ask, "something waits on nora");
  for (const body of [{ later: { asks: [ask], until, userId: "ukim" } }, { later: { asks: [ask], until }, who: "ukim" }, { later: { asks: [ask], until: "x" } }]) assert.equal((await w.act("nora", body)).status, 400);
  assert.equal((await w.act("kim", { later: { asks: [ask], until } })).status, 404);
  assert.equal((await w.act("noraAi", { later: { asks: [ask], until } })).status, 403);
  assert.deepEqual(await w.act("nora", { later: { asks: [ask], until } }), { status: 200, ok: true });
  assert.ok((await mine())[1].includes(ask));
  const tool = async (args) => await w.tool("noraAi", "manage", { action: "asks", args: { op: "later", ...args } });
  assert.deepEqual(JSON.parse((await tool({ asks: [ask], until: "now" })).text), { asks: [ask], until: null });
  assert.ok((await mine())[0].includes(ask));
  assert.equal((await tool({ asks: [ask], until: new Date(until).toISOString() })).isError ?? false, false);
  assert.ok((await mine())[1].includes(ask));
  for (const args of [{ asks: [ask] }, { asks: [ask], until: "tomorrow-ish" }, { asks: [ask], until: "2027-01-02T09:00:00" }, { asks: ["ob-999"], until: new Date(until).toISOString() }, { asks: [ask], until: "now", why: "x" }]) assert.equal((await tool(args)).isError, true, JSON.stringify(args));
  assert.ok((await mine())[1].includes(ask), "a time that can't be read brings nothing back");
});
