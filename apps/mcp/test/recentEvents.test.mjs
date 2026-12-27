// The last days of an append-only log held between asks (`src/workspaceStore/recentEvents.js`). The bots page asks for a
// month of mail events and a week of obligations every minute, and read about 44,000 rows each time (@supa,
// 2026-12-26). Fake values only.
//
// Sabotage, confirmed: `holds` answering true fails "a log that was put back"; `keep` ignored fails "only what is asked
// for"; `slice(over)` turned to `slice(0, max)` fails "the newest are kept";
// `dropped` cleared once fewer than `max` are held fails "it goes on saying so".
import test from "node:test";
import assert from "node:assert/strict";
import { recentEvents } from "../src/workspaceStore/recentEvents.js";
import { botEvents } from "../src/workspaceStore/botEvents.js";
import { botScorecards } from "../src/workspaceStore/botScorecard.js";
import { obligationLog } from "../src/workspaceStore/obligationLog.js";
import { durableSqlite } from "./durableSqlite.mjs";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-26T12:00:00Z");

/** A log of `at` and `name`, and how many rows each ask was handed. */
function world(options = {}) {
  const { sql, transact } = durableSqlite();
  sql.exec("CREATE TABLE log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, name TEXT)");
  let rows = 0;
  const counted = { exec: (query, ...binds) => {
    const got = sql.exec(query, ...binds).toArray();
    rows += got.length;
    return { toArray: () => got };
  } };
  const log = recentEvents(counted, { table: "log", columns: ["name"], span: 7 * DAY, ...options });
  return {
    sql,
    transact,
    add: (at, name) => sql.exec("INSERT INTO log (at, name) VALUES (?, ?)", at, name),
    names: (at = NOW) => log.read(at).events.filter((event) => event.at >= at - 7 * DAY).map((event) => event.name),
    dropped: (at = NOW) => log.read(at).dropped,
    rows: () => {
      const was = rows;
      rows = 0;
      return was;
    },
  };
}

test("a second ask reads only what was written since the first", () => {
  const w = world();
  for (let index = 0; index < 12_000; index += 1) w.add(NOW - DAY + index, `e${index}`);
  assert.equal(w.names().length, 12_000);
  w.rows();
  w.add(NOW, "new");
  assert.equal(w.names().at(-1), "new");
  assert.ok(w.rows() <= 2, "one new row, and the last one checked");
});

test("only the window is answered: older rows never, and one that ages out goes", () => {
  const w = world();
  w.add(NOW - 8 * DAY, "old");
  w.add(NOW - 6 * DAY, "in");
  // Dated before the window though written inside it, as a late record is.
  w.add(NOW - 9 * DAY, "backdated");
  w.add(NOW - HOUR, "fresh");
  assert.deepEqual(w.names(), ["in", "fresh"]);
  assert.deepEqual(w.names(NOW + 2 * DAY), ["fresh"]);
  assert.deepEqual(w.names(NOW), ["in", "fresh"], "an earlier time asked later is read again");
});

test("a row dated before one written ahead of it is kept", () => {
  const w = world();
  w.add(NOW - HOUR, "second");
  w.add(NOW - 2 * HOUR, "first");
  assert.deepEqual(w.names(), ["second", "first"]);
});

test("only what is asked for is held", () => {
  const w = world({ keep: (row) => row.name !== "skip" });
  w.add(NOW, "skip");
  w.add(NOW, "keep");
  assert.deepEqual(w.names(), ["keep"]);
});

test("past the most it holds, the newest are kept and it says so", () => {
  const w = world({ max: 3 });
  for (const name of ["a", "b", "c", "d"]) w.add(NOW, name);
  assert.deepEqual(w.names(), ["b", "c", "d"]);
  assert.equal(w.dropped(), true);
});

test("it goes on saying so while anything it let go of is still in the window, whatever leaves first", () => {
  const w = world({ max: 3 });
  // Written out of time order: the one let go is dated after one that is kept.
  w.add(NOW, "let go");
  w.add(NOW - 6 * DAY, "old");
  w.add(NOW + 1, "c");
  w.add(NOW + 2, "d");
  assert.deepEqual(w.names(NOW + 2), ["old", "c", "d"]);
  assert.deepEqual(w.names(NOW + 2 * DAY), ["c", "d"]);
  assert.equal(w.dropped(NOW + 2 * DAY), true, "fewer than the most are held, and one of the window is still missing");
  assert.equal(w.dropped(NOW + 7 * DAY), true, "the window's first moment is in it");
  assert.equal(w.dropped(NOW + 7 * DAY + 1), false);
});

test("a log that was put back to an earlier copy, or a write that was undone, is read again", () => {
  const w = world();
  w.add(NOW - HOUR, "kept");
  assert.throws(() => w.transact(() => {
    w.add(NOW, "undone");
    assert.deepEqual(w.names(), ["kept", "undone"]);
    throw new Error("undo");
  }));
  assert.deepEqual(w.names(), ["kept"]);
  w.sql.exec("DELETE FROM log");
  w.sql.exec("DELETE FROM sqlite_sequence");
  w.add(NOW - 5, "other");
  assert.deepEqual(w.names(), ["other"]);
});

test("scorecards count a busy month whole, its newest asks and answers included", () => {
  const { sql } = durableSqlite();
  let clock = NOW - 20 * DAY;
  const events = botEvents(sql, { now: () => clock });
  // 20,000 was the most one ask read, oldest first: everything after it was missing.
  for (let index = 0; index < 10_100; index += 1) {
    clock += 1000;
    const note = { bot: "kim-bot", noteKey: `n${index}`, note: `areas/ops/mail/n${index}.md` };
    events.record({ ...note, event: "asked", mailKind: "ask", addressed: "one" });
    clock += 1000;
    events.record({ ...note, event: "answered" });
  }
  clock = NOW - HOUR;
  events.record({ bot: "kim-bot", noteKey: "last", note: "areas/ops/mail/last.md", event: "asked", mailKind: "ask", addressed: "one" });
  sql.exec("CREATE TABLE IF NOT EXISTS ws_bot_asks (bot TEXT, note_key TEXT, note TEXT, kind TEXT, at INTEGER)");
  const [card] = botScorecards(sql, { at: NOW });
  assert.equal(card.windows.find((each) => each.days === 30).requests, 10_101);
  assert.equal(card.windows.find((each) => each.days === 1).requests, 1);
});

test("what is held never decides who may see it: each ask is judged as it comes", () => {
  const { sql } = durableSqlite();
  const log = obligationLog(sql, { now: () => NOW });
  log.opened({ id: "1", kind: "mail", bot: "kim-bot", path: "private/a.md", at: NOW - HOUR });
  log.opened({ id: "2", kind: "mail", bot: "kim-bot", path: "areas/b.md", at: NOW - HOUR });
  const opened = (sees) => log.summary({ window: "7d", at: NOW, sees }).bots[0]?.opened;
  assert.equal(opened(() => true), 2);
  assert.equal(opened((path) => !path.startsWith("private/")), 1);
  assert.equal(opened(() => false), undefined);
});
