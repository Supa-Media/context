// Long-poll and catch-up cursor for a bot's check-in (`src/workspaceStore/botCursor.js`, `serveBotCheck.js`,
// `orient/botCheck.js`; agent mail v2, change 9, the runner half, Seyi, 2026-12-05). Fake values only.
//
// Sabotage: make `newSince` ignore `after` → "a held check-in with a cursor waits for the next ask, not what was
// already there" fails; drop `owedEvent` from `askedAfter` → "a line to everyone never ends a hold" fails; drop the
// `sees` test → "a note this reader can't read never ends a hold nor shows in a catch-up" fails; drop the `fresh`
// test → "a first check-in is never held" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { botInbox, MAX_PER_BOT } from "../src/workspaceStore/botInbox.js";
import { botCursor, MAX_CHECK_WAIT_MS, parseCursor, WAIT_LOOK_MS } from "../src/workspaceStore/botCursor.js";
import { serveBotCheck } from "../src/workspaceStore/serveBotCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { botCheckAnswer, CHECK_HOLDS, FULL_AFTER_MS, MAX_CHECK_WAIT_S } from "../src/orient/botCheck.js";

let durableSqlite = null;
try {
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const T0 = Date.parse("2026-12-06T05:00:00Z");
const MIN = 60 * 1000;
const KIM = "areas/ops/mail/kim.md";
const LEE = "areas/ops/mail/lee.md";
const HIDDEN = "areas/private/mail/kim.md";

function world() {
  const { sql } = durableSqlite();
  let clock = T0;
  const now = () => clock;
  const inbox = botInbox(sql, { now });
  let during = null;
  const waits = [];
  const wait = async (ms) => {
    waits.push(ms);
    clock += ms;
    const hook = during;
    during = null;
    hook?.();
  };
  const store = { sql, rows: null, areaRoutines: { inbox } };
  const sees = (path) => path !== HIDDEN;
  const ask = (note, extra = {}) => inbox.add({ bot: "finance", note, kind: "mail", area: "areas/ops", from: "kim", at: clock, addressed: "one", ...extra });
  const check = async (fields = {}) => await serveBotCheck(store, { bot: "finance", fullAfterMs: FULL_AFTER_MS, ...fields }, sees, { now, wait });
  return { sql, inbox, ask, check, waits, now, at: (t) => (clock = t), duringWait: (hook) => (during = hook), cursors: botCursor(sql, { now, wait }) };
}

test("every check-in carries a cursor that moves only when the bot's log does", { skip }, async () => {
  const w = world();
  const first = await w.check();
  assert.equal(first.cursor, 0);
  w.ask(KIM);
  const second = await w.check();
  assert.ok(second.cursor > 0);
  assert.deepEqual(second.items.map((item) => item.note), [KIM]);
  assert.equal((await w.check()).cursor, second.cursor);
  assert.equal(parseCursor(String(second.cursor)), second.cursor);
  assert.equal(parseCursor("-1"), null);
  assert.equal(parseCursor("12abc"), null);
});

test("a catch-up names what reached the bot since its cursor and left: answered, closed or dropped", { skip }, async () => {
  const w = world();
  await w.check();
  const { cursor } = await w.check();
  w.ask(KIM);
  w.ask(LEE);
  w.at(T0 + MIN);
  w.inbox.clear("finance", { note: KIM }, T0 + MIN);
  w.inbox.close("finance", { note: LEE }, { reason: "not mine" });
  // A third ask the queue drops: more than it keeps arrive after it.
  w.at(T0 + 2 * MIN);
  w.ask("areas/ops/mail/old.md");
  for (let i = 0; i < MAX_PER_BOT; i++) {
    w.at(T0 + 3 * MIN + i);
    w.ask(`areas/ops/mail/n${i}.md`);
  }
  const out = await w.check({ after: cursor });
  assert.equal(out.items.length, MAX_PER_BOT);
  const states = Object.fromEntries(out.missed.lines.map((line) => [line.note, line.state]));
  // The newest MAX_MISSED are kept and the rest counted; still-waiting notes are not repeated.
  assert.equal(out.missed.more + out.missed.lines.length, 3);
  assert.ok(out.missed.lines.every((line) => !out.items.some((item) => item.note === line.note)));
  assert.deepEqual(states, { [KIM]: "answered", [LEE]: "closed", "areas/ops/mail/old.md": "dropped" });
  // Without a cursor there is no catch-up.
  assert.equal((await w.check()).missed, undefined);
});

test("a held check-in with a cursor waits for the next ask, not what was already there", { skip }, async () => {
  const w = world();
  await w.check();
  w.ask(KIM);
  const { cursor } = await w.check();
  w.duringWait(() => w.ask(LEE));
  const out = await w.check({ after: cursor, waitMs: 60 * 1000 });
  assert.equal(out.held, WAIT_LOOK_MS);
  assert.deepEqual(out.items.map((item) => item.note).sort(), [KIM, LEE]);
  assert.ok(out.cursor > cursor);
});

test("a held check-in with nothing new answers when its time is up, and never past the cap", { skip }, async () => {
  const w = world();
  await w.check();
  const { cursor } = await w.check();
  const out = await w.check({ after: cursor, waitMs: 5000 });
  assert.equal(out.held, 5000);
  assert.deepEqual(out.items, []);
  const capped = await w.check({ after: cursor, waitMs: 10 * 60 * 1000 });
  assert.equal(capped.held, MAX_CHECK_WAIT_MS);
});

test("without a cursor, anything already waiting answers at once", { skip }, async () => {
  const w = world();
  await w.check();
  w.ask(KIM);
  const out = await w.check({ waitMs: 60 * 1000 });
  assert.equal(out.held, undefined);
  assert.equal(w.waits.length, 0);
  assert.deepEqual(out.items.map((item) => item.note), [KIM]);
});

test("a first check-in is never held, nor one after a long gap: the gateway answers those in full", { skip }, async () => {
  const w = world();
  const first = await w.check({ waitMs: 60 * 1000 });
  assert.equal(first.previousAt, null);
  assert.equal(w.waits.length, 0);
  w.at(T0 + FULL_AFTER_MS + MIN);
  const late = await w.check({ waitMs: 60 * 1000 });
  assert.equal(w.waits.length, 0);
  assert.equal(late.held, undefined);
});

test("a line to everyone never ends a hold, nor a line in a helper's own note", { skip }, async () => {
  const w = world();
  await w.check();
  const { cursor } = await w.check();
  w.duringWait(() => w.ask(KIM, { addressed: "everyone" }));
  const out = await w.check({ after: cursor, waitMs: 3000 });
  assert.equal(out.held, 3000);
  assert.equal(w.cursors.newSince("finance", cursor, () => true), false);
});

test("a note this reader can't read never ends a hold nor shows in a catch-up", { skip }, async () => {
  const w = world();
  await w.check();
  const { cursor } = await w.check();
  w.duringWait(() => w.ask(HIDDEN));
  const out = await w.check({ after: cursor, waitMs: 3000 });
  assert.equal(out.held, 3000);
  assert.deepEqual(out.missed.lines, []);
  assert.deepEqual(out.items, []);
  // Another bot's ask is never this one's.
  w.inbox.add({ bot: "ops", note: KIM, kind: "mail", from: "kim", at: w.now(), addressed: "one" });
  assert.equal(w.cursors.newSince("finance", cursor, () => true), true, "the hidden ask is logged for finance");
  assert.equal(w.cursors.newSince("finance", cursor, (path) => path !== HIDDEN), false);
});

test("the object client passes the wait and cursor, and keeps only a whole-number cursor", async () => {
  const calls = [];
  const client = { botsState: async () => null, botsCheck: async (fields) => (calls.push(fields), { served: true, items: [], cursor: 42, missed: { lines: [{ note: KIM, state: "dropped" }], more: 0 } }) };
  const bots = objectFirstBots({ client, home: "object", scope: "team", names: [], workspaceId: "ws_fake" });
  assert.deepEqual(await bots.check("finance", { after: 7, waitMs: 30000, fullAfterMs: FULL_AFTER_MS }), { items: [], previousAt: null, cursor: 42, missed: { lines: [{ note: KIM, state: "dropped" }], more: 0 } });
  assert.equal(calls[0].after, 7);
  assert.equal(calls[0].waitMs, 30000);
  const bad = objectFirstBots({ client: { botsState: async () => null, botsCheck: async () => ({ served: true, items: [], cursor: "7; drop" }) }, home: "object", scope: "team", names: [], workspaceId: "ws_fake" });
  assert.equal((await bad.check("finance")).cursor, null);
});

const bound = async () => [{ bot: "finance", name: "Finance" }];
const text = (result) => result.content.map((part) => part.text).join("\n");
const orientStore = (check) => ({ objectBots: { check }, actor: { workspaceId: "ws-test" } });

test("the answer ends with the cursor, adds what it missed, and passes the hold on", async () => {
  const asked = [];
  const store = orientStore(async (bot, options) => (asked.push({ bot, ...options }), { items: [], previousAt: T0, cursor: 9, missed: { lines: [{ note: KIM, kind: "mail", from: "kim", at: T0, state: "dropped" }], more: 2 } }));
  const out = text(await botCheckAnswer(store, "Finance", null, T0 + MIN, bound, { wait: "30", cursor: "4" }));
  assert.deepEqual(asked, [{ bot: "finance", after: 4, waitMs: CHECK_HOLDS ? 30000 : 0, fullAfterMs: FULL_AFTER_MS }]);
  assert.match(out, /^Nothing waiting for Finance now\./);
  assert.match(out, /Since your cursor, no longer waiting \(the newest 1; 2 more before them\):/);
  assert.match(out, /- ask from kim, 2026-12-06T05:00:00Z, dropped from your queue unanswered \(open it\): areas\/ops\/mail\/kim\.md/);
  assert.match(out, /cursor: "9"/);
  const nothing = text(await botCheckAnswer(orientStore(async () => ({ items: [], previousAt: T0, cursor: 9 })), "Finance", null, T0 + MIN, bound, { wait: 20 }));
  // Holding is off for now (`CHECK_HOLDS`): a check-in with wait answers at once.
  const said = CHECK_HOLDS ? "Nothing new in 20 seconds. Check in again with wait and this cursor." : "Nothing new. Check again in 5 minutes.";
  assert.equal(nothing, `${said}\ncursor: "9" (pass it back as cursor on your next check-in to catch up on anything you miss)`);
  // A first check-in's full answer carries the cursor too.
  const full = async () => ({ content: [{ type: "text", text: "FULL" }] });
  assert.match(text(await botCheckAnswer(orientStore(async () => ({ items: [], previousAt: null, cursor: 3 })), "Finance", full, T0, bound)), /^FULL\n\ncursor: "3"/);
});

test("a wait out of range or a cursor that is not one is refused before anything is asked", async () => {
  let called = 0;
  const store = orientStore(async () => (called++, { items: [], previousAt: T0 }));
  for (const hold of [{ wait: MAX_CHECK_WAIT_S + 1 }, { wait: -1 }, { wait: "soon" }, { cursor: "abc" }, { cursor: "1.5" }]) {
    const result = await botCheckAnswer(store, "Finance", null, T0, bound, hold);
    assert.equal(result.isError, true, JSON.stringify(hold));
  }
  assert.equal(called, 0);
});
