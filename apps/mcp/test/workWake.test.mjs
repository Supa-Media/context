// An idle bot with work it can move is started again (`src/workspaceStore/workWake.js`, SUPA-325). Seyi, 2026-12-24:
// "Yes, build it", to waking idle bots every hour while they have work they can move. Made-up bots and mail only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. the state check dropped from `notFree` → "a bot that is running" fails.
//  2. the rest dropped from `wakesFor` → "the same rows left twice" fails; for a failing bot → "tried once" fails.
//  3. every accepted row counted in `movable` → "what counts" fails.
//  4. `over` not asked, `since` or a person's line ignored in `finishedWork.js` → "mail about finished projects" fails.
//  5. `reader` made always true, or `inbox.check` for `inbox.list` → "the bot's own list" fails.
//  6. `APART_MS` dropped from `take` → "bots take turns" fails.
//  7. the waiting-only one-try guard dropped → "open work that only waits" fails.
//  8. `noNewRows` made to need equal lengths → "a waiting row leaving" and "finishes its movable row" fail.
//  9. `heldToDate` not asked in `stuck` → "only the bot's own block" fails; reading `blocker.due` there → the same and
//     "a deadline holds nothing back"; a missing time read as waited → "only the bot's own block"; held rows kept in
//     `prior.work` → "no change when it goes"; `carried` dropped → "saved again"; no `since` on a project → "a
//     deadline holds nothing back".
// 10. `dated` rows left in `young` → "blocked and saved lately".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { at as stamp, line, note, workspace } from "./mailRowsFixture.mjs";
import { seedSeats } from "./orgSeats.mjs";
import { viaRunner } from "../src/botRunner/deliver.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { planOf as runnerTakes, wokenIn } from "../../../infra/bot-runner/src/wakePrompt.js";
import { kindOf, planOf } from "../src/workspaceStore/wakePlan.js";
import { ownedProjects } from "../src/projects/object/ownedProjects.js";
import { LOOK_MS, MAX_STILL, REST_MS, dueWithinHour, movable, notFree, openWork, noNewRows, stuck, wakesFor, workWake, workWakeOn } from "../src/workspaceStore/workWake.js";

const T0 = Date.parse("2026-12-24T06:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const IDLE = { state: "idle", spentUsd: 1, raisedUsd: 0, health: { ok: true } };
const CARD = { props: { runs_on: "cloudflare", harness: "claude-code", daily_limit: "20" } };

function world({ bots = ["builder"], recent = [] } = {}) {
  const { sql } = workspace({ now: T0 });
  let clock = T0;
  const w = { status: IDLE, work: [["a", "1"]], told: [], asked: [], read: [], on: true, taken: true, armed: 0 };
  const make = () => workWake(sql, {
    cardOf: (bot) => (bots.includes(bot) ? CARD : null),
    statusOf: async (bot) => (w.asked.push(bot), w.status),
    workOf: async (bot) => (w.read.push(bot), { work: w.work, moves: w.moves ?? w.work.length, plan: { yours: { count: 1, rows: [] } }, soonestDue: w.soonestDue ?? null, held: w.held ?? [], young: w.young ?? [] }),
    recent: () => recent,
    tell: async (message) => (w.told.push(message), { ok: w.taken }),
    enabled: () => w.on, arm: () => (w.armed += 1), now: () => clock,
  });
  return Object.assign(w, { wake: make(), restart: () => (w.wake = make()), bots, sql, at: () => clock, tick: (ms) => (clock += ms),
    /** The next look at a bot, when it is due. */
    next: () => ((clock = Math.max(clock, w.wake.wake())), w.wake.run()) });
}

test("the timed look is hourly", () => {
  assert.equal(LOOK_MS, 60 * 60 * 1000);
});

test("an idle bot with work is woken an hour on, and told what is open", async () => {
  const w = world();
  assert.equal(w.wake.wake(), null, "nothing is set before the runner is handed something for a bot");
  w.wake.noted("builder");
  assert.equal(w.armed, 1);
  assert.equal(w.wake.wake(), T0 + LOOK_MS);
  assert.equal(await w.wake.run(), null, "not before");
  assert.equal((await w.next()).woke, true);
  assert.deepEqual(w.told, [{ type: "work", bot: "builder", plan: { yours: { count: 1, rows: [] } } }]);
  assert.equal(w.wake.wake(), T0 + 2 * LOOK_MS);
});

test("a bot that is running, waiting, paused, signed out, out of money or unknown is left alone and none of its work is read", async () => {
  for (const status of [{ ...IDLE, state: "running" }, { ...IDLE, state: "waiting" }, { ...IDLE, state: "paused" }, { ...IDLE, health: { ok: false, why: "no sign-in" } }, { ...IDLE, spentUsd: 20 }, null]) {
    const w = world();
    w.status = status;
    w.wake.noted("builder");
    assert.equal((await w.next()).woke, false);
    assert.deepEqual([w.told, w.read], [[], []], JSON.stringify(status));
  }
  assert.equal(notFree({ ...IDLE, spentUsd: 20, raisedUsd: 5 }, CARD), null, "raised for today");
});

test("a bot whose runs failed is tried once, then rests", async () => {
  const w = world();
  w.status = { ...IDLE, health: { ok: false, why: "failing" } };
  w.wake.noted("builder");
  assert.equal((await w.next()).woke, true, "only a new wake starts it again");
  const until = w.at() + REST_MS - LOOK_MS;
  while (w.at() < until) await w.next();
  assert.equal(w.told.length, 1);
});

test("a bot with nothing it can move is never woken", async () => {
  const w = world();
  w.work = [];
  w.wake.noted("builder");
  for (let i = 0; i < 10; i += 1) assert.equal((await w.next()).why, "no_work");
  assert.deepEqual(w.told, []);
});

test("the same rows left twice rest the bot for 6 hours, though its own replies changed their versions", async () => {
  const w = world();
  w.wake.noted("builder");
  w.work = [["a", "1"]];
  await w.next();
  w.work = [["a", "2"]];
  await w.next();
  const restedFrom = w.at();
  w.work = [["a", "3"]];
  while (w.wake.wake() < restedFrom + REST_MS) await w.next();
  assert.equal(w.told.length, MAX_STILL, "two wakes in six hours, not one an hour");
  while (w.told.length === MAX_STILL) await w.next();
  assert.ok(w.at() - restedFrom >= REST_MS);
  const after = w.at();
  while (w.wake.wake() < after + REST_MS) await w.next();
  assert.equal(w.told.length, MAX_STILL + 1, "after the rest it gets one more try, not two");
});

test("progress or new work wakes it again; a resting bot wakes when a row changes", async () => {
  const w = world();
  w.work = [["a", "1"], ["b", "1"], ["c", "1"]];
  w.wake.noted("builder");
  await w.next();
  w.work = [["a", "1"], ["b", "1"]];
  assert.equal((await w.next()).woke, true, "one row fewer");
  w.work = [["a", "1"], ["b", "1"], ["d", "1"]];
  assert.equal((await w.next()).woke, true, "a new row");
  assert.equal((await w.next()).woke, true, "the second try at the same rows");
  assert.equal((await w.next()).why, "left");
  w.work = [["a", "2"], ["b", "1"], ["d", "1"]];
  assert.equal((await w.next()).woke, true, "a changed row");
  assert.deepEqual(wakesFor([["a", "1"]], { work: [["a", "1"], ["b", "1"]], wokeAt: T0, rested: true }, T0 + MIN), { wake: false, still: 0, rested: true }, "a row that left while it rested is no reason");
});

test("bots take turns, a minute apart or more, each every hour, and a restart keeps the times", async () => {
  const names = Array.from({ length: 10 }, (_, i) => `bot-${i}`);
  const w = world({ bots: names });
  for (const name of names) w.wake.noted(name);
  w.restart();
  const times = [];
  for (let i = 0; i < 20; i += 1) times.push([(await w.next()).bot, w.at()]);
  assert.deepEqual(times.slice(0, 10).map(([bot]) => bot), names);
  for (let i = 1; i < 20; i += 1) assert.ok(times[i][1] - times[i - 1][1] >= MIN);
  for (let i = 0; i < 10; i += 1) assert.equal(times[i + 10][1] - times[i][1], LOOK_MS);
});

test("bots already idle are found from recent check-ins; one no longer run here is dropped", async () => {
  const w = world({ recent: ["builder", "laptop"] });
  assert.equal(w.wake.wake(), T0 + LOOK_MS, "with no new mail");
  assert.equal((await w.next()).bot, "builder");
  w.bots.pop();
  assert.equal((await w.next()).why, "not_here");
  assert.equal(w.wake.wake(), null, "and nothing is left to look at");
});

test("a wake the runner did not take is sent again, and a look that throws moves on", async () => {
  const w = world();
  w.taken = false;
  w.wake.noted("builder");
  for (let i = 0; i < 4; i += 1) assert.equal((await w.next()).why, "not_taken");
  w.taken = true;
  assert.equal((await w.next()).woke, true);
  w.status = { get state() { throw new Error("broken"); } };
  const before = w.wake.wake();
  await assert.rejects(w.next());
  assert.equal(w.wake.wake(), before + LOOK_MS, "it is not tried again at once");
});

test("the switch turns it off", async () => {
  for (const value of ["off", "0", "false", " No "]) assert.equal(workWakeOn({ CONTEXT_WORK_WAKE: value }), false);
  assert.equal(workWakeOn({}), true);
  const w = world();
  w.wake.noted("builder");
  w.on = false;
  assert.equal(w.wake.wake(), null);
  w.tick(LOOK_MS);
  assert.equal(await w.wake.run(), null);
});

test("what counts: rows to act on and its own approvals, never one waiting, a notice, or one it just said it is on", () => {
  assert.equal(movable({ disposition: "actionable" }, T0), true);
  assert.equal(movable({ disposition: "review", roles: ["approve"] }, T0), true);
  assert.equal(movable({ disposition: "review", roles: ["approve"], via: ["ada"] }, T0), false, "a person's own approval");
  for (const disposition of ["review", "waiting", "info"]) assert.equal(movable({ disposition }, T0), false, disposition);
  const on = { disposition: "actionable", state: "accepted", at: T0 - 30 * MIN };
  assert.equal(movable(on, T0), false);
  assert.equal(movable({ ...on, due: T0 - 1 }, T0), true, "late");
  assert.equal(movable({ ...on, at: T0 - 3 * 60 * MIN }, T0), true, "said long ago");
});

// ── The real work list ──

const MAIL = "inbox/mail/direct/pos-1--pos-2.md";
const NOTE = "0199a000-0000-7000-8000-000000000001";

async function office(topics, { statuses = {}, saved = 40 } = {}) {
  const space = workspace({ now: Date.parse(stamp(50, 21)) });
  seedSeats(space.sql, []);
  await space.make(NOTE, MAIL, note(topics.map(([topic, from = "planner"], i) => line(stamp(10 + i, 21), from, "builder", `[topic: ${topic}] Please look.`, { kind: "ask" }))));
  const people = commentPings(space.sql);
  people.learn("@ada", "acct-ada");
  const paths = Object.fromEntries(Object.keys(statuses).map((id) => [`projects/${id.toLowerCase()}/about.md`, id]));
  const facts = {
    jobs: () => ({ jobs: { areas: "areas" } }),
    props: ({ paths: asked }) => ({ props: asked.filter((path) => paths[path]).map((path) => ({ path, props: JSON.stringify({ properties: { status: statuses[paths[path]] } }) })) }),
    projectList: () => ({ projects: Object.entries(paths).map(([path, id]) => ({ id, path, updatedAt: Date.parse(stamp(saved, 21)) })) }),
  };
  const card = { path: "bots/ada/builder/about.md", folder: "bots/ada/builder", slug: "builder", ownerFolder: "ada", props: { bot: "builder", belongs_to: "@ada", ...CARD.props } };
  const bots = { cards: () => [card], cardOf: () => card, cardOfMail: () => card, texSits: () => false };
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const inbox = botInbox(space.sql, { rows: space.rows, now: () => space.clock.now, directory: () => bots });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, facts, commentPings: people, mailBots: mailBots(space.sql), areaRoutines: { bots, inbox }, handles: { get: () => ({ kind: "user", id: "acct-ada" }) } };
  const threads = space.threads(NOTE);
  topics.forEach(([topic, from = "planner"], i) => {
    const thread = threads.find((row) => row.topic === topic).id.split(":")[1];
    inbox.add({ bot: "builder", noteId: NOTE, note: MAIL, kind: "mail", from, at: Date.parse(stamp(10 + i, 21)), ask: true, addressed: "one", thread, threadKey: thread });
  });
  return { store, inbox, card, now: space.clock.now, open: () => openWork(store, "builder", card, space.clock.now, { reader: () => true }), work: async (reader = () => true) => (await openWork(store, "builder", card, space.clock.now, { reader })).work };
}

test("the bot's own list is read without counting as a check-in", async () => {
  const w = await office([["Tent"], ["Chairs"]]);
  assert.equal((await w.work()).length, 2);
  assert.deepEqual(await w.work(() => false), [], "and never a note its person can't open");
  assert.deepEqual(await w.work(() => null), [], "nor one where that can't be decided");
  assert.equal(w.inbox.lastCheck("builder"), null);
});

test("mail about finished projects wakes nobody; an open or unknown project, a person's line, or an ask since then still does", async () => {
  const statuses = { "ORG-1": "finished", "ORG-2": "in progress", "ORG-3": "done" };
  const count = async (...topics) => (await (await office(topics, { statuses })).work()).length;
  assert.equal(await count(["ORG-1 closed"]), 0);
  assert.equal(await count(["ORG-1 and ORG-3 notes"]), 0);
  assert.equal(await count(["ORG-1 blocks ORG-2"]), 1);
  assert.equal(await count(["ORG-9 question"]), 1);
  assert.equal(await count(["ORG-1 is broken", "@ada"]), 1);
  const late = await office([["ORG-1 broke"]], { statuses, saved: 5 });
  assert.equal((await late.work()).length, 1, "asked after the project ended");
});

test("a row the bot blocked is left alone until then; the date pulls the look and the row counts again", async () => {
  const w = await office([["Tent"]]);
  assert.equal((await w.work()).length, 1);
  const [item] = w.inbox.list("builder", () => true, w.now, true);
  assert.equal(w.inbox.block("builder", { workKey: item.workKey, on: "planner", until: w.now + 40 * MIN }, w.now), true);
  const before = await w.open();
  assert.deepEqual([before.work, before.moves, before.plan, before.held.length], [[], 0, {}, 1]);
  assert.equal(before.soonestDue, w.now + 40 * MIN, "looked at when the date comes");
  const lapsed = await openWork(w.store, "builder", w.card, w.now + 41 * MIN, { reader: () => true });
  assert.deepEqual([lapsed.work.length, lapsed.moves, lapsed.held], [1, 1, []]);
});

test("a row the bot blocked is no change when it goes, and is new when it comes back", async () => {
  const w = world();
  w.work = [["a", "1"], ["b", "1"]];
  w.wake.noted("builder");
  await w.next();
  await w.next();
  w.work = [["a", "1"]];
  w.held = ["b"];
  assert.equal((await w.next()).why, "left", "putting b off earns no extra wake");
  assert.equal((await w.next()).why, "left");
  w.work = [["a", "1"], ["b", "1"]];
  w.held = [];
  assert.equal((await w.next()).woke, true, "the date came");
  assert.equal(w.told.length, 3);
});

test("only the bot's own block holds a row back, and a row with no time is not stuck", () => {
  const task = (over) => ({ kind: "mail", disposition: "waiting", blocker: { owner: "planner" }, ...over });
  assert.equal(stuck(task(), T0), false, "no time it has waited since");
  assert.equal(stuck(task({ since: null, at: null }), T0), false);
  assert.equal(stuck(task({ at: T0 - 60 * MIN, until: T0 + MIN }), T0), false, "blocked until later");
  assert.equal(stuck(task({ at: T0 - 60 * MIN, until: T0 }), T0), true, "the block ended");
  assert.equal(stuck(task({ at: T0 - 60 * MIN, blocker: { owner: "planner", due: T0 + 30 * 24 * 60 * MIN } }), T0), true, "a deadline ahead");
  assert.equal(stuck({ kind: "project", disposition: "review", status: "in progress" }, T0), false, "a project row with no times");
});

test("a deadline holds nothing back: a project or a step due later still gets its one try", async () => {
  const w = await office([]);
  const due = w.now + 30 * 24 * 60 * MIN;
  const owned = (since) => ownedProjects(
    { projects: () => [{ path: "projects/tent/about.md" }], propsAt: () => ({ status: "in progress", owner: "builder", assignee: "planner", due: "2027-01-25" }), textOf: () => null, isBot: (name, bot = "builder") => name === bot, updatedAt: () => since },
    "builder", () => true, w.now,
  );
  w.store.apps = { describe: (_bot, items) => items, holder: () => null, work: () => owned(w.now - 31 * MIN) };
  const project = await w.open();
  assert.deepEqual([project.work.length, project.moves, project.held, project.young], [1, 0, [], []]);
  w.store.apps = { describe: (_bot, items) => items, holder: () => null, work: () => owned(w.now - MIN) };
  const fresh = await w.open();
  assert.deepEqual([fresh.work, fresh.young], [[], [project.work[0][0]]], "saved a minute ago");
  assert.equal((await w.open()).work.length, 0);
  const step = { kind: "doc", disposition: "waiting", step: "code", since: w.now - 31 * MIN, blocker: { owner: "planner", due } };
  assert.equal(stuck(step, w.now), true);
});

test("a project already tried and saved again is not forgotten, so its return earns no second try", async () => {
  const w = world();
  w.moves = 0;
  w.wake.noted("builder");
  assert.equal((await w.next()).woke, true);
  w.work = [];
  w.young = ["a"];
  assert.equal((await w.next()).why, "left");
  w.work = [["a", "1"]];
  w.young = [];
  assert.equal((await w.next()).why, "left");
  assert.equal(w.told.length, 1);
});

test("a project the bot blocked and saved lately is held, not also carried as young", async () => {
  const w = await office([]);
  w.store.apps = { describe: (_bot, items) => items, holder: () => null, work: () => ownedProjects(
    { projects: () => [{ path: "projects/tent/about.md" }], propsAt: () => ({ status: "in progress", owner: "builder", assignee: "builder" }), textOf: () => null, isBot: (name, bot = "builder") => name === bot, updatedAt: () => w.now - MIN },
    "builder", () => true, w.now,
  ) };
  const [[id, version]] = (await w.open()).work;
  assert.equal(w.inbox.block("builder", { task: id, version, on: "planner", until: w.now + 40 * MIN }, w.now), true);
  const blocked = await w.open();
  assert.deepEqual([blocked.work, blocked.held, blocked.young], [[], [id], []]);
});

test("nothing open and one tried row saved lately earns no wake, though another settled", async () => {
  const w = world();
  w.moves = 0;
  w.work = [["a", "1"], ["b", "1"]];
  w.wake.noted("builder");
  assert.equal((await w.next()).woke, true);
  w.work = [];
  w.young = ["a"];
  assert.equal((await w.next()).why, "left");
  assert.equal(w.told.length, 1);
});

test("open work that only waits is worth one try, then later hourly looks leave it alone", async () => {
  assert.equal(noNewRows([["a", "1"]], [["a", "2"]]), true, "a version change is not a new row");
  assert.equal(noNewRows([["a", "1"]], [["b", "1"]]), false);
  const w = world();
  w.moves = 0;
  w.wake.noted("builder");
  assert.equal((await w.next()).woke, true, "one try");
  for (let i = 0; i < 8; i += 1) assert.equal((await w.next()).woke, false);
  assert.equal(w.told.length, 1, "the same waiting rows do not wake it again");
  w.tick(REST_MS);
  assert.equal((await w.next()).woke, false, "the six-hour rest does not retry a wait that did not change");
  assert.equal(w.told.length, 1);
  w.work = [["a", "1"], ["b", "1"]];
  assert.equal((await w.next()).woke, true, "a new waiting row gets its own try");
  assert.equal(w.told.length, 2);
});

test("a waiting row leaving does not earn the rows that remain another try", async () => {
  const w = world();
  w.moves = 0;
  w.work = [["a", "1"], ["b", "1"]];
  w.wake.noted("builder");
  assert.equal((await w.next()).woke, true, "one try for both");
  assert.equal((await w.next()).woke, false);
  w.work = [["a", "1"]];
  assert.equal((await w.next()).woke, false, "b closed");
  w.tick(REST_MS);
  assert.equal((await w.next()).woke, false);
  assert.equal(w.told.length, 1);
  w.work = [["a", "1"], ["b", "1"]];
  assert.equal((await w.next()).woke, true, "b came back, so it is new");
});

test("a run that finishes its movable row is not started again for the wait beside it", async () => {
  const w = world();
  w.moves = 1;
  w.work = [["a", "1"], ["b", "1"]];
  w.wake.noted("builder");
  assert.equal((await w.next()).woke, true);
  w.moves = 0;
  w.work = [["b", "1"]];
  assert.equal((await w.next()).woke, false, "b already had its try in that run");
  assert.equal(w.told.length, 1);
});

test("a movable row due within the hour is looked at then, not at the next hourly turn", async () => {
  const w = world();
  w.soonestDue = T0 + LOOK_MS + 20 * MIN;
  w.wake.noted("builder");
  assert.equal((await w.next()).woke, true);
  assert.equal(w.wake.wake(), w.soonestDue);
});

test("overdue work does not pull the next look forward", async () => {
  assert.equal(dueWithinHour(T0, T0), false, "due now is already due");
  assert.equal(dueWithinHour(T0 - MIN, T0), false, "overdue");
  assert.equal(dueWithinHour(T0 + LOOK_MS, T0), true, "due at the hour");
  assert.equal(dueWithinHour(T0 + LOOK_MS + 1, T0), false, "later than the hour");
  const w = world();
  w.soonestDue = T0;
  w.wake.noted("builder");
  assert.equal((await w.next()).woke, true);
  assert.equal(w.wake.wake(), T0 + 2 * LOOK_MS, "overdue stays on the hourly turn");
  w.soonestDue = w.at();
  assert.equal((await w.next()).woke, true);
  assert.equal(w.wake.wake(), T0 + 3 * LOOK_MS, "due now stays on the hourly turn");
});

test("a late ask it sent wakes a bot once; a newly late one wakes it once more; one it chased never", async () => {
  const w = await office([]);
  const late = (thread, more) => ({ bot: "planner", note: MAIL, thread, state: "unanswered", dueAt: w.now - MIN, overdue: true, ...more });
  let sent = [late("t1", { chase: true })];
  w.store.areaRoutines.inbox = Object.assign(Object.create(w.inbox), w.inbox, { states: { sentBy: () => sent } });
  const one = await w.open();
  assert.deepEqual([one.work.length, one.moves, Object.keys(one.plan)], [1, 0, ["bot"]], "a late ask it sent is still work to chase");
  const looks = world();
  looks.wake.noted("builder");
  const look = async () => {
    ({ work: looks.work, moves: looks.moves } = await w.open());
    return looks.next();
  };
  const firstUntil = looks.at() + REST_MS - LOOK_MS;
  while (looks.at() < firstUntil) await look();
  assert.equal(looks.told.length, 1, "once, not on every look");
  sent = [...sent, late("t2", { chase: true })];
  await look();
  const secondUntil = looks.at() + REST_MS - LOOK_MS;
  while (looks.at() < secondUntil) await look();
  assert.equal(looks.told.length, 2);
  sent = [late("t1", { chased: true }), late("t2", { chased: true })];
  assert.deepEqual((await w.open()).work, []);
});

test("a wait is left alone for its first 30 minutes", () => {
  const task = (over) => ({ kind: "mail", disposition: "waiting", blocker: { owner: "planner" }, at: T0 - 29 * MIN, ...over });
  assert.equal(stuck(task(), T0), false);
  assert.equal(stuck(task({ at: T0 - 31 * MIN }), T0), true);
  assert.equal(stuck({ kind: "handover", disposition: "info" }, T0), false);
});

test("each open row is planned by what it waits on", () => {
  const kinds = [
    ["yours", { kind: "mail", disposition: "actionable" }],
    ["decision", { kind: "doc", disposition: "actionable", step: "brief" }],
    ["decision", { kind: "mail", disposition: "waiting", blocker: { owner: "@ada" } }],
    ["assist", { kind: "doc", disposition: "review", step: "brief", via: ["ada"] }],
    ["assist", { kind: "for_person", disposition: "review" }],
    ["bot", { kind: "doc", disposition: "actionable", step: "qa" }],
    ["bot", { kind: "sent", disposition: "waiting", bot: "planner" }],
    ["bot", { kind: "project", disposition: "waiting", status: "in progress", holds: false, blocker: { owner: "planner" } }],
    ["code", { kind: "doc", disposition: "actionable", step: "code" }],
    ["verify", { kind: "doc", disposition: "actionable", step: "live" }],
    ["verify", { kind: "mail", disposition: "waiting", blocker: { owner: null, due: T0 } }],
    ["close", { kind: "project", disposition: "review", status: "in progress" }],
    [null, { kind: "project", disposition: "review", status: "backlog" }],
    [null, { kind: "project", disposition: "review", status: "in progress", step: "QA", due: T0 }],
    [null, { kind: "handover", disposition: "info" }],
  ];
  for (const [kind, task] of kinds) assert.equal(kindOf(task), kind, JSON.stringify(task));
  const many = Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, note: "a.md", kind: "mail", disposition: "actionable", due: T0 - i }));
  const { yours } = planOf(many);
  assert.deepEqual([yours.count, yours.rows.length, yours.rows[0].id], [9, 6, "t8"], "soonest due first");
  const long = planOf([{ id: "t", note: "n".repeat(900), kind: "doc", disposition: "waiting", step: "code", thread: "t".repeat(200), blocker: { owner: "o".repeat(200) }, due: T0 }]);
  assert.deepEqual(runnerTakes(long), long, "the runner takes what is sent, however long a name is");
});

test("the runner is handed an unhurried item with the plan and nothing else", async () => {
  const sent = [];
  const env = { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "on", BOT_RUNNER: { fetch: async (_url, init) => (sent.push(JSON.parse(init.body)), Response.json({ ok: true })) } };
  const card = { path: "bots/ada/builder/about.md", folder: "bots/ada/builder", ownerFolder: "ada", props: { bot: "builder", belongs_to: "@ada", ...CARD.props } };
  assert.equal((await viaRunner(env, "ws_1", { type: "work", bot: "builder", plan: { code: { count: 1, rows: [] } }, text: "secret" }, () => card, "team")).ok, true);
  assert.deepEqual(sent[0].item, { type: "work", plan: { code: { count: 1, rows: [] } }, unified: "1" });
  assert.equal(sent[0].urgent, false);
  assert.equal(sent[0].batchMinutes, 1);
});

// SUPA-367: a waiting project row with an intrinsic blocker keeps the saved recheck as `until`, so the hourly look
// leaves it out of the open set, the wake plan and RUN_WOKEN, holds it in `held`, pulls the look to its recheck date
// when that is within the hour, and returns it when the recheck date comes.
test("waiting rows with a saved recheck stay off the plan, hold the look, and return at the recheck", async () => {
  const w = await office([]);
  const paths = Array.from({ length: 12 }, (_, i) => `projects/p${i}/about.md`);
  w.store.projectStalls = { owned: (bot, sees, at) => ownedProjects({
    projects: () => paths.map((path) => ({ path })),
    propsAt: () => ({ status: "in progress", owner: "builder", builder: "builder", assignee: "planner" }),
    textOf: () => null, isBot: (name, bot = "builder") => name === bot,
    updatedAt: () => w.now - 31 * MIN,
  }, bot, sees, at) };
  const first = await openWork(w.store, "builder", w.card, w.now, { reader: () => true });
  assert.deepEqual([first.work.length, first.moves, first.plan.bot?.count, first.held],
    [12, 0, 12, []], "twelve waiting rows, one try each before a recheck is saved");
  for (const [id, version] of first.work) {
    assert.equal(w.inbox.block("builder", { task: id, version, on: "planner", until: w.now + LOOK_MS + 40 * MIN }, w.now), true);
  }
  const during = await openWork(w.store, "builder", w.card, w.now + LOOK_MS, { reader: () => true });
  assert.deepEqual([during.work, during.moves, during.plan, during.held.length, during.soonestDue],
    [[], 0, {}, 12, w.now + LOOK_MS + 40 * MIN]);
  assert.equal(wokenIn(during.plan), "", "not named in RUN_WOKEN while held");
  let clock = w.now;
  const told = [];
  const timed = workWake(w.store.sql, {
    cardOf: () => w.card, statusOf: async () => IDLE,
    workOf: (bot, card, at) => openWork(w.store, bot, card, at, { reader: () => true }),
    tell: async (message) => (told.push(message), { ok: true }),
    now: () => clock,
  });
  timed.noted("builder", w.now);
  const look = await timed.run(w.now + LOOK_MS);
  assert.deepEqual([look.woke, look.why, look.work, told.length], [false, "no_work", 0, 0], "no plan and no wake while all wait on rechecks");
  assert.equal(timed.wake(), w.now + LOOK_MS + 40 * MIN, "the look is pulled to the recheck date within the hour");
  clock = w.now + LOOK_MS + 40 * MIN;
  const back = await timed.run(clock);
  assert.equal(back.woke, true, "the recheck date returns the row");
  assert.equal(told.length, 1);
  assert.equal(told[0].plan.bot?.count, 12);
  const named = wokenIn(told[0].plan).split(",").filter(Boolean);
  assert.ok(named.length > 0 && named.every((id) => first.work.some(([each]) => each === id)), "RUN_WOKEN names the returned rows");
});

test("a waiting row whose version changes opens again before its saved recheck date", async () => {
  const w = await office([]);
  const props = { status: "in progress", owner: "builder", builder: "builder", assignee: "planner" };
  w.store.projectStalls = { owned: (bot, sees, at) => ownedProjects({
    projects: () => [{ path: "projects/tent/about.md" }],
    propsAt: () => props,
    textOf: () => null, isBot: (name, bot = "builder") => name === bot,
    updatedAt: () => w.now - 31 * MIN,
  }, bot, sees, at) };
  const first = await openWork(w.store, "builder", w.card, w.now, { reader: () => true });
  const [[id, version]] = first.work;
  assert.equal(w.inbox.block("builder", { task: id, version, on: "planner", until: w.now + 3 * HOUR }, w.now), true);
  const held = await openWork(w.store, "builder", w.card, w.now + MIN, { reader: () => true });
  assert.deepEqual([held.work, held.held], [[], [id]]);
  // A relevant change (new mail in its thread, or an edit to the row) gives it a new version: the pin misses.
  props.status = "blocked on review";
  const changed = await openWork(w.store, "builder", w.card, w.now + 2 * MIN, { reader: () => true });
  assert.equal(changed.work.length, 1);
  assert.equal(changed.work[0][0], id);
  assert.notEqual(changed.work[0][1], version);
  assert.deepEqual([changed.held, changed.moves], [[], 0]);
  assert.equal(changed.plan.bot?.count, 1);
});

test("the object wires it: each bot the runner is handed something for is looked at, and the alarm runs it", () => {
  const source = readFileSync(new URL("../src/workspaceStore.js", import.meta.url), "utf8");
  assert.equal(source.match(/store\.workWake\??\.noted\(message\.bot\)/g)?.length, 3); // the runner's two, and one Tex took a message for
  assert.match(source, /workwake: \{ wake: \(\) => store\.workWake\?\.wake\(\) \?\? null \}/);
  assert.match(source, /runIfDue\("workwake", "work_wake_failed", \(\) => store\.workWake\.run\(\)\)/);
});
