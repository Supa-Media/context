// The CTO is shown the idle bots and the projects nobody has started, and assigns them (`src/workspaceStore/assignWork.js`,
// SUPA-473). Seyi, 2026-12-25: "I would rather have the CTO assign work". Made-up bots and projects.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `chart.cto !== mailJoinName(bot)` dropped from `rowFor` → "only the bot in the CTO position" fails.
//  2. `seatsUnder` made to return every bot seat → "only bots that report up to the CTO" fails.
//  3. `unstarted` made always true, or `looksAgainLater` dropped from it → "what is left out" fails.
//  4. `sees` not handed to `projects` → "a project the CTO's person can't open" fails.
//  5. the version made from the whole row → "the same bots and projects" fails.
//  6. `assign` not carried by `store/objectBots.js` → "in the CTO's work list" fails.
//  7. `if (known) return` dropped from `idle` → "looked at once" fails; `soon` dropped → the same.
//  8. `given` dropped from `aboutSaved.js` → "passed a project" fails.
//  9. `idle` made true with work it can move, or for a failing bot → "what a look says" fails.
// 10. `assign` not handed to `workTasks` in `openWork` → "the CTO is started" fails.
// 11. the CTO's own second position not left out of its team → "only bots that report up to the CTO" fails.
// 12. `AGAIN_MS` not applied → "found running" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { noCard } from "./cardRead.mjs";
import { seedSeats } from "./orgSeats.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { aboutSaved } from "../src/workspaceStore/aboutSaved.js";
import { IDLE_KEPT_MS, MAX_PROJECTS_SHOWN, assignWorkHere, assignWorkOn, ctoSeat } from "../src/workspaceStore/assignWork.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { serveBotCheck } from "../src/workspaceStore/serveBotCheck.js";
import { kindOf, planOf } from "../src/workspaceStore/wakePlan.js";
import { AGAIN_MS, LOOK_MS, movable, openWork, workWake } from "../src/workspaceStore/workWake.js";

const T0 = Date.parse("2026-12-26T18:00:00Z");
const HOUR = 3_600_000;
const fold = (name) => name.toLowerCase().replace(/\s+/g, "-");
const CARDS = new Map(["Chief", "Builder", "Tester", "Writer"].map((name) => [fold(name), { path: `bots/nora/${fold(name)}/about.md`, props: { bot: name, mail_name: fold(name), runs_on: "cloudflare", harness: "claude-code", helper_limit: "8" } }]));
const cardOf = (name) => CARDS.get(fold(String(name))) ?? null;
const SEATS = [
  { id: "pos-1", title: "Company lead", kind: "human", actor: "user_fake", path: "organization/positions/company-lead/about.md" },
  { id: "pos-3", title: "CTO", kind: "bot", actor: "chief", parent: "pos-1", path: "organization/positions/cto/about.md" },
  { id: "pos-5", title: "DevOps lead", kind: "human", actor: "user_other", parent: "pos-3" },
  { id: "pos-6", title: "Engineer", kind: "bot", actor: "builder", parent: "pos-3" },
  { id: "pos-7", title: "Tester", kind: "bot", actor: "tester", parent: "pos-5" },
  { id: "pos-8", title: "Writer", kind: "bot", actor: "writer", parent: "pos-1" },
  { id: "pos-9", title: "Operations lead", kind: "bot", actor: "chief", parent: "pos-3" },
];
const PROJECTS = {
  "projects/later/about.md": { status: "backlog", priority: "P2", title: "Later one" },
  "projects/first/about.md": { status: "to do", priority: "P0", title: "First one", area: "Search", next: "Write the brief", assignee: "unassigned" },
  "projects/held/about.md": { status: "in progress", assignee: "Builder" },
};

/** The workspace object as far as this row goes. */
function world({ projects = PROJECTS, seats = SEATS, env = {} } = {}) {
  const { sql } = durableSqlite();
  seedSeats(sql, seats);
  let clock = T0;
  const w = { sql, projects, sooned: [], at: () => clock, tick: (ms) => (clock += ms) };
  const store = {
    sql, rows: null, projectHandoff: true,
    areaRoutines: { inbox: botInbox(sql, { now: () => clock }), bots: { cardOf, cardOfMail: cardOf } },
    projectStalls: { projects: (sees) => Object.entries(w.projects).filter(([path]) => sees(path)).map(([path, props]) => ({ path, props })) },
    workWake: { soon: (bot) => w.sooned.push(bot) },
  };
  store.assignWork = assignWorkHere(store, { env });
  const client = { botsState() {}, botsCheck: (fields) => serveBotCheck(store, fields, () => true, { now: () => clock }) };
  const objectBots = objectFirstBots({ client, home: "object", workspaceId: "ws_fake", scope: "team", names: [] });
  const call = async (bot, options = {}) => {
    const answer = await botCheckAnswer({ treeFacts: noCard, objectBots }, bot, null, clock, async () => [{ bot, name: bot }], { work: true, ...options });
    assert.ok(!answer.isError, answer.content[0].text);
    return JSON.parse(answer.content[0].text).tasks.filter((task) => task.kind === "assign");
  };
  return Object.assign(w, { store, work: store.assignWork, call, row: (bot = "chief", sees = () => true) => store.assignWork.rowFor(bot, sees, clock) });
}

test("an idle bot and an unstarted project are one row in the CTO's work list, most urgent first, that it can act on", async () => {
  const w = world();
  assert.deepEqual(await w.call("chief"), [], "nobody is idle");
  w.work.idle("builder", true, T0);
  const [task, ...more] = await w.call("chief");
  assert.equal(more.length, 0);
  assert.deepEqual([task.disposition, task.priority, task.note], ["actionable", "P0", "organization/positions/cto/about.md"]);
  assert.deepEqual(task.bots, [{ bot: "builder", positions: ["Engineer"], helpers: 8, holds: 1 }]);
  assert.deepEqual(task.projects.map((each) => each.note), ["projects/first/about.md", "projects/later/about.md"]);
  assert.deepEqual(task.projects[0], { note: "projects/first/about.md", title: "First one", priority: "P0", area: "Search", next: "Write the brief" });
  assert.match(task.how, /set assignee: to the bot/);
  assert.equal(movable(task, T0), true);
  assert.equal(planOf([task]).yours.count, 1);
  assert.equal(kindOf(task), "yours");
});

test("the CTO is started for it: the row counts as work it can move, and only for the CTO", async () => {
  const w = world();
  w.work.idle("builder", true, T0);
  const open = (bot) => openWork(w.store, bot, cardOf(bot), T0, { reader: () => true });
  const { work, moves, plan } = await open("chief");
  assert.deepEqual([work.length, moves, plan.yours.rows[0].note], [1, 1, "organization/positions/cto/about.md"]);
  assert.equal((await open("builder")).moves, 0);
});

test("only the bot in the CTO position is shown it, whoever holds it, and a workspace with no such position shows nobody", async () => {
  const w = world();
  w.work.idle("builder", true, T0);
  for (const bot of ["builder", "tester", "writer"]) assert.deepEqual(await w.call(bot), [], bot);
  const moved = world({ seats: SEATS.map((seat) => (seat.id === "pos-3" ? { ...seat, title: "Chief Technology Officer", actor: "writer" } : seat.id === "pos-8" ? { ...seat, actor: "chief" } : seat)) });
  moved.work.idle("builder", true, T0);
  assert.deepEqual([moved.row("chief"), moved.row("writer")?.bots.length], [null, 1]);
  const none = world({ seats: SEATS.filter((seat) => seat.id !== "pos-3") });
  none.work.idle("builder", true, T0);
  assert.deepEqual([none.row(), none.sooned], [null, []]);
  assert.equal(ctoSeat([{ id: "pos-3", title: "CTO", kind: "human", actor: "user_fake" }]), null, "a person is not sent a bot's row");
});

test("only bots that report up to the CTO are shown, through any positions between, and never the CTO", () => {
  const w = world();
  for (const bot of ["builder", "tester", "writer", "chief", "stranger"]) w.work.idle(bot, true, T0);
  assert.deepEqual(w.row().bots.map((each) => each.bot), ["builder", "tester"]);
  assert.deepEqual(w.sooned, ["chief", "chief"], "and only theirs has the CTO looked at");
});

test("what is left out: started, held, put off, not yet to be looked at, or with no status", () => {
  const w = world({ projects: {} });
  w.work.idle("builder", true, T0);
  const shown = (props) => ((w.projects = { "projects/p/about.md": props }), w.row() !== null);
  for (const status of ["backlog", "to do", "todo", "Not started", "planned"]) assert.equal(shown({ status }), true, status);
  for (const status of ["in progress", "verifying", "done", "paused", "parked", "on hold", "deferred", "idea", undefined]) assert.equal(shown({ status }), false, String(status));
  assert.equal(shown({ status: "backlog", assignee: "@nora" }), false);
  assert.equal(shown({ status: "backlog", look_again: "2026-12-29" }), false);
  assert.equal(shown({ status: "to do", look_again: "2026-12-29" }), false);
  assert.equal(shown({ status: "backlog", look_again: "2026-12-26" }), true);
});

test("a project the CTO's person can't open is not in the row, and a long list says how many more there are", () => {
  const w = world();
  w.work.idle("builder", true, T0);
  assert.deepEqual(w.row("chief", (path) => !path.includes("first")).projects.map((each) => each.note), ["projects/later/about.md"]);
  assert.equal(w.row("chief", () => false), null);
  w.projects = Object.fromEntries(Array.from({ length: MAX_PROJECTS_SHOWN + 3 }, (_, i) => [`projects/p${i}/about.md`, { status: "backlog" }]));
  assert.deepEqual([w.row().projects.length, w.row().more], [MAX_PROJECTS_SHOWN, 3]);
});

test("the same bots and projects keep the row's version, so a block on it holds; a new one of either brings it back", async () => {
  const w = world();
  w.work.idle("builder", true, T0);
  const [task] = await w.call("chief");
  const [blocked] = await w.call("chief", { block: { id: task.id, version: task.version, on: "a brief", until: T0 + 6 * HOUR } });
  assert.equal(blocked.disposition, "waiting");
  w.projects = { ...PROJECTS, "projects/first/about.md": { ...PROJECTS["projects/first/about.md"], next: "Other words" }, "projects/more/about.md": { status: "in progress", assignee: "Builder" } };
  assert.equal((await w.call("chief"))[0].disposition, "waiting", "a word and a count changed");
  w.work.idle("tester", true, T0);
  const [again] = await w.call("chief");
  assert.deepEqual([again.disposition, again.id, again.version === task.version], ["actionable", task.id, false]);
});

test("a bot newly idle has the CTO looked at once, and only when there is something to assign", () => {
  const w = world();
  for (let i = 0; i < 3; i += 1) w.work.idle("builder", true, T0 + i * HOUR);
  assert.deepEqual(w.sooned, ["chief"]);
  w.work.idle("builder", false, T0);
  assert.equal(w.row(), null, "busy again");
  w.work.idle("builder", true, T0);
  assert.equal(w.sooned.length, 2);
  w.projects = {};
  w.work.idle("tester", true, T0);
  assert.equal(w.sooned.length, 2, "nothing to assign");
  w.projects = PROJECTS;
  w.tick(IDLE_KEPT_MS);
  assert.equal(w.row(), null, "nobody has looked at either for hours");
});

test("a bot passed a project is not shown as idle any more", () => {
  const w = world();
  w.work.idle("builder", true, T0);
  Object.assign(w.store, { projectHolders: { saved: () => ({ from: null, to: "builder" }) }, rows: { byNoteId: () => ({ path: "projects/first/about.md" }) }, lifecycleAsks: { treeChanged() {} } });
  aboutSaved(w.store, "notes/n1.md");
  assert.equal(w.row(), null);
  assert.deepEqual(w.sooned, ["chief", "builder"], "and it is started now");
});

test("what a look says: idle only with nothing it can move, and a bot found running is looked at again in 10 minutes", async () => {
  const { sql } = durableSqlite();
  const told = [];
  const IDLE = { state: "idle", spentUsd: 0, health: { ok: true } };
  let [status, seen] = [IDLE, { work: [], moves: 0 }];
  let throws = false;
  const wake = workWake(sql, { cardOf, statusOf: async () => status, workOf: async () => seen, tell: async () => ({ ok: true }), now: () => T0, idle: (bot, isIdle) => { told.push(isIdle); if (throws) throw new Error("no"); } });
  wake.noted("builder", T0);
  let at = T0;
  const look = async () => ((at = wake.wake(at)), await wake.run(at), told.at(-1));
  assert.equal(await look(), true);
  seen = { work: [["a", "1"]], moves: 1 };
  for (let i = 0; i < 4; i += 1) assert.equal(await look(), false, "work it can move, woken or left to rest");
  seen = { work: [], moves: 0 };
  status = { ...IDLE, health: { ok: false, why: "failing" } };
  assert.equal(await look(), false);
  status = { ...IDLE, state: "paused" };
  assert.equal(await look(), false);
  assert.equal(wake.wake(at) - at, LOOK_MS);
  status = { ...IDLE, state: "running" };
  assert.equal(await look(), false);
  assert.equal(wake.wake(at) - at, AGAIN_MS);
  const before = told.length;
  status = null;
  await look();
  assert.equal(told.length, before, "no answer says nothing");
  [status, throws] = [IDLE, true];
  assert.equal(await look(), true, "a failure to note it does not fail the look");
});

test("the switch", () => {
  assert.deepEqual(["off", "0", "false", undefined, "on"].map((value) => assignWorkOn({ CONTEXT_ASSIGN_WORK: value })), [false, false, false, true, true]);
  const w = world({ env: { CONTEXT_ASSIGN_WORK: "off" } });
  w.work.idle("builder", true, T0);
  assert.deepEqual([w.row(), w.sooned], [null, []]);
});
