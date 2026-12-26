// Each manager on the org chart is shown its idle bots and the projects nobody has started, and assigns them
// (`src/workspaceStore/assignWork.js`, SUPA-473). Seyi, 2026-12-25: "why are we hardcording the CTO? this is an org wide
// problem and should generalize on the org chart". Made-up bots and projects.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `managerFor(bot) === manager` made true in `rowOf` → "each manager is shown its own bots" fails.
//  2. a person's delegate dropped from `managerBot` → "a person's bots" fails.
//  3. `managerOf` (`darkRelay.js`) made to read a bot's first seat alone → "a bot above itself" fails.
//  4. `unstarted` made always true, or `looksAgainLater` dropped from it → "what is left out" fails.
//  5. `sees` not handed to `projects` → "a project the manager's person can't open" fails.
//  6. the version made from the whole row → "the same bots and projects" fails.
//  7. `assign` not carried by `store/objectBots.js` → "in their manager's work list" fails.
//  8. `if (known) return` dropped from `idle` → "looked at once" fails; `soon` dropped → the same.
//  9. `given` dropped from `aboutSaved.js` → "passed a project" fails.
// 10. `idle` made true with work it can move, or for a failing bot → "what a look says" fails.
// 11. `assign` not handed to `workTasks` in `openWork` → "the manager is started" fails.
// 12. `forManager` made always true → "names a builder" fails.
// 13. `AGAIN_MS` not applied → "found running" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { noCard } from "./cardRead.mjs";
import { seedSeats } from "./orgSeats.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { aboutSaved } from "../src/workspaceStore/aboutSaved.js";
import { IDLE_KEPT_MS, MAX_PROJECTS_SHOWN, assignWorkHere, assignWorkOn } from "../src/workspaceStore/assignWork.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { serveBotCheck } from "../src/workspaceStore/serveBotCheck.js";
import { kindOf, planOf } from "../src/workspaceStore/wakePlan.js";
import { AGAIN_MS, LOOK_MS, movable, openWork, workWake } from "../src/workspaceStore/workWake.js";

const T0 = Date.parse("2026-12-26T18:00:00Z");
const HOUR = 3_600_000;
const fold = (name) => name.toLowerCase().replace(/\s+/g, "-");
const CARDS = new Map(["Chief", "Builder", "Tester", "Editor", "Writer", "Aide"].map((name) => [fold(name), { path: `bots/nora/${fold(name)}/about.md`, props: { bot: name, mail_name: fold(name), belongs_to: "@nora", runs_on: "cloudflare", harness: "claude-code", helper_limit: "8" } }]));
const cardOf = (name) => CARDS.get(fold(String(name))) ?? null;
/** Two teams, each under a bot, and both of those under a person whose delegate is Aide. No title says who manages. */
const SEATS = [
  { id: "pos-1", title: "Founder", kind: "human", actor: "user_fake", handle: "nora", path: "organization/positions/founder/about.md" },
  { id: "pos-2", title: "Planning", kind: "bot", actor: "chief", parent: "pos-3" },
  { id: "pos-3", title: "Head of building", kind: "bot", actor: "chief", parent: "pos-1", path: "organization/positions/building/about.md" },
  { id: "pos-4", title: "Head of words", kind: "bot", actor: "editor", parent: "pos-1", path: "organization/positions/words/about.md" },
  { id: "pos-6", title: "Engineer", kind: "bot", actor: "builder", parent: "pos-3" },
  { id: "pos-7", title: "Tester", kind: "bot", actor: "tester", parent: "pos-3" },
  { id: "pos-8", title: "Writer", kind: "bot", actor: "writer", parent: "pos-4" },
];
const PEOPLE = { "areas/people/nora.md": { kind: "person", delegate: "Aide" } };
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
    sql, rows: null, projectHandoff: true, areasRootNow: () => "areas",
    facts: { props: ({ paths }) => ({ props: paths.filter((path) => PEOPLE[path]).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: PEOPLE[path] }) })) }) },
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

test("an idle bot and an unstarted project are one row in their manager's work list, most urgent first, that it can act on", async () => {
  const w = world();
  assert.deepEqual(await w.call("chief"), [], "nobody is idle");
  w.work.idle("builder", true, T0);
  const [task, ...more] = await w.call("chief");
  assert.equal(more.length, 0);
  assert.deepEqual([task.disposition, task.priority, task.note], ["actionable", "P0", "organization/positions/building/about.md"]);
  assert.deepEqual(task.bots, [{ bot: "builder", positions: ["Engineer"], helpers: 8, holds: 1 }]);
  assert.deepEqual(task.projects.map((each) => each.note), ["projects/first/about.md", "projects/later/about.md"]);
  assert.deepEqual(task.projects[0], { note: "projects/first/about.md", title: "First one", priority: "P0", area: "Search", next: "Write the brief" });
  assert.match(task.how, /set assignee: to the bot/);
  assert.equal(movable(task, T0), true);
  assert.equal(planOf([task]).yours.count, 1);
  assert.equal(kindOf(task), "yours");
});

test("the manager is started for it: the row counts as work it can move", async () => {
  const w = world();
  w.work.idle("builder", true, T0);
  const open = (bot) => openWork(w.store, bot, cardOf(bot), T0, { reader: () => true });
  const { work, moves, plan } = await open("chief");
  assert.deepEqual([work.length, moves, plan.yours.rows[0].note], [1, 1, "organization/positions/building/about.md"]);
  assert.equal((await open("builder")).moves, 0);
});

test("each manager is shown its own bots and nobody else's, at every level, and a bot with nobody above it is shown to nobody", async () => {
  const w = world();
  for (const bot of ["builder", "tester", "writer", "stranger"]) w.work.idle(bot, true, T0);
  const shown = async (bot) => (await w.call(bot))[0]?.bots.map((each) => each.bot) ?? null;
  assert.deepEqual([await shown("chief"), await shown("editor")], [["builder", "tester"], ["writer"]]);
  for (const bot of ["builder", "writer", "aide", "stranger"]) assert.equal(await shown(bot), null, bot);
  assert.deepEqual(w.sooned, ["chief", "chief", "editor"]);
  assert.equal(w.row("editor").note, "organization/positions/words/about.md");
  const vacant = world({ seats: SEATS.map((seat) => (seat.id === "pos-3" ? { ...seat, actor: null } : seat)) });
  vacant.work.idle("builder", true, T0);
  assert.deepEqual([vacant.row(), vacant.sooned], [null, []]);
});

test("a person's bots are shown to the bot that is their delegate, and a bot above itself is not its own manager", () => {
  const w = world();
  for (const bot of ["chief", "editor"]) w.work.idle(bot, true, T0);
  assert.deepEqual(w.row("aide").bots.map((each) => [each.bot, each.positions]), [["chief", ["Planning", "Head of building"]], ["editor", ["Head of words"]]]);
  assert.equal(w.row("aide").note, "organization/positions/founder/about.md");
  assert.deepEqual([w.row("chief"), w.sooned], [null, ["aide", "aide"]]);
});

test("a project that names a builder is for that bot's manager; any other is for whoever has a bot that fits, whoever owns it", () => {
  const w = world({ projects: {} });
  for (const bot of ["builder", "writer"]) w.work.idle(bot, true, T0);
  const shown = (props) => ((w.projects = { "projects/p/about.md": { status: "backlog", ...props } }), ["chief", "editor"].filter((bot) => w.row(bot) !== null));
  assert.deepEqual(shown({ builder: "Builder" }), ["chief"]);
  assert.deepEqual(shown({ builder: "Tester (busy)" }), ["chief"], "another of its bots");
  assert.deepEqual(shown({ builder: "Writer and Builder" }), ["chief", "editor"]);
  for (const props of [{}, { builder: "" }, { builder: "@nora" }, { builder: "Stranger" }, { owner: "Editor", area: "words" }]) assert.deepEqual(shown(props), ["chief", "editor"], JSON.stringify(props));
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

test("a project the manager's person can't open is not in the row, and a long list says how many more there are", () => {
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

test("a bot newly idle has its manager looked at once, and only when there is something to assign", () => {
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
