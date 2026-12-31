// A project nobody holds is in its lowest owner's inbox, to assign (`packages/projects/rules/ownedProjects.js`, SUPA-473), with
// the bots that have room (`projectRoom.js`). Seyi, 2026-12-25: "if something doesnt have an assignee, we tell the owner to
// assign it based on the lifecycle steps", and "lets limit to 1.5x helper count". Made-up bots and projects.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `triage` made always null → "the first bot of its ladder" fails; `ladder(props)[0]` read as the last → the same.
//  2. `isPutOff` made always false, or `backlog` counted as put off → "what is not asked about" / "the first bot" fail.
//  3. `NOBODY` not asked in `assigneeOf` → "says there is none" fails.
//  4. `unassigned` not read in `wakePlan.js` → "started for it" fails; not carried by `workList.js` → the same.
//  5. `room` put into the row's version → "brings nothing back" fails.
//  6. `openStep` not handed over in `projectStalls.js` → "the open lifecycle step" fails.
//  8. `isPutOff` or `lookAgainLater` dropped from `held` in `projectStalls.js` → "the workspace's own list" fails.
//  8. `chainAt` made to keep nothing, or to keep it for good → "read once in five minutes" fails.
//  7. `PROJECTS_PER_BOT` made 3, a finished project counted, or a paused bot listed → "4 projects" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { workTasks } from "../src/orient/workList.js";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { ownedProjects, triageAsk } from "../src/projects/rules.js";
import { roomNow } from "../src/projects/rules.js";
import { CHAIN_MS, projectStallWatch } from "../src/projects/object/projectStalls.js";
import { kindOf, planOf } from "../src/workspaceStore/wakePlan.js";
import { movable } from "../src/workspaceStore/workWake.js";

/** The watch with the people its own bots and facts say. */
const stallWatch = (db, given) => projectStallWatch(db, { ...given, people: objectPeople(given).people });

const T0 = Date.parse("2026-12-26T18:00:00Z");
const fold = (name) => name.toLowerCase().replace(/\s+/g, "-");
const card = (helpers, extra = {}) => ({ props: { runs_on: "cloudflare", harness: "claude-code", helper_limit: String(helpers), ...extra } });
const CARDS = { lead: card(20), builder: card(10), tester: card(5), resting: card(10, { paused: "true" }), elsewhere: { props: {} } };
const mailOf = (name) => (CARDS[fold(String(name))] ? fold(String(name)) : null);
const LADDER = ["lead", "chief"];

/** What `bot` is shown of one project with `props`. */
const shown = (props, bot, extra = {}) => ownedProjects({
  projects: () => [{ path: "projects/p/about.md" }], propsAt: () => props, textOf: () => null, isBot: (name, mail) => fold(name) === mail,
  isKnown: (name) => mailOf(name) !== null, updatedAt: () => 0, ladder: () => LADDER, ...extra,
}, bot, () => true, T0)[0];
const taskFor = async (props, bot, extra) => (await workTasks(bot, { items: [], projects: [shown(props, bot, extra)] }))[0];

test("a project nobody holds is held by the first bot of its ladder, asked to assign it, and by nobody else", () => {
  for (const props of [{ status: "backlog" }, { status: "to do", owner: "@nora" }, {}, { status: "in progress", owner: "@nora" }, { status: "planned", builder: "someone new" }]) {
    const item = shown(props, "lead");
    assert.deepEqual([item.holds, item.unassigned, item.ask], [true, true, triageAsk(null)], JSON.stringify(props));
    assert.equal(shown(props, "chief"), undefined, "one owner at a time, the lowest");
  }
  assert.equal(shown({ status: "backlog", owner: "Builder" }, "builder").holds, false, "an owner the ladder passed over waits on whoever has it");
  assert.equal(shown({ status: "backlog" }, "lead", { ladder: () => [] }), undefined, "with no ladder nobody is asked");
});

test("what is not asked about: held, being built, finished or put off; one not yet to be looked at is no task", async () => {
  for (const props of [{ status: "backlog", assignee: "Builder" }, { status: "in progress", builder: "Builder" }, ...["done", "paused", "parked", "on hold", "deferred", "idea"].map((status) => ({ status }))]) {
    assert.equal(shown(props, "lead"), undefined, JSON.stringify(props));
  }
  assert.equal((await taskFor({ status: "backlog", look_again: "2026-12-29" }, "lead")).disposition, "info");
  assert.equal((await taskFor({ status: "backlog", look_again: "2026-12-26" }, "lead")).disposition, "actionable");
});

test("an assignee line that says there is none is no holder", () => {
  for (const assignee of ["unassigned", "Unassigned (queued)", "none", "TBD", ""]) assert.equal(shown({ status: "backlog", assignee }, "lead")?.unassigned, true, assignee);
});

test("the owner is started for it, though the project is in the backlog", async () => {
  const task = await taskFor({ status: "backlog", priority: "P1" }, "lead");
  assert.deepEqual([task.disposition, movable(task, T0), kindOf(task), planOf([task]).yours.count], ["actionable", true, "yours", 1]);
  assert.match(task.ask, /set assignee/);
  assert.match(task.ask, /the one bot that will carry it from start to finish, not one for each step/, "one bot keeps it (Seyi, 2026-12-27)");
  assert.match(task.ask, /name yourself and say in ask what it waits on/);
  assert.doesNotMatch(task.ask, /look_again|YYYY/, "a backlog project is not snoozed to a date (Seyi, 2026-12-25)");
  const kept = await taskFor({ status: "backlog", assignee: "Lead", ask: "Waits on the new door" }, "lead");
  assert.deepEqual([kept.unassigned, kept.ask, kindOf(kept)], [undefined, "Waits on the new door", null], "one its owner keeps is not asked about again");
});

test("who has room is told beside the row, and a change of it brings nothing back", async () => {
  const room = [{ bot: "builder", positions: ["Engineer"], room: 3 }];
  const [one, two] = [await taskFor({ status: "backlog" }, "lead", { roomFor: () => room }), await taskFor({ status: "backlog" }, "lead")];
  assert.deepEqual([one.room, two.room, one.version], [room, undefined, two.version]);
});

test("a bot may hold 4 projects, whatever its helpers, and only one with room that a runner starts is named", () => {
  const seats = [["Head", "lead"], ["Engineer", "builder"], ["Reviewer", "builder"], ["Tester", "tester"], ["Rest", "resting"], ["Away", "elsewhere"], ["Empty", null]].map(([title, actor], i) => ({ id: `pos-${i}`, title, kind: "bot", actor }));
  const held = (assignee, n, status = "in progress") => Array.from({ length: n }, () => ({ status, assignee }));
  const now = (projects) => roomNow({ projects, seats, mailOf, cardOf: (name) => CARDS[fold(name)] }).map(({ bot, room }) => [bot, room]);
  assert.deepEqual(now([]), [["builder", 4], ["lead", 4], ["tester", 4]]);
  assert.deepEqual(now([...held("Builder", 3), ...held("Builder", 5, "done"), ...held("Builder", 5, "paused"), ...held("Tester", 3), ...held("Tester", 1, "backlog"), { status: "in progress", builder: "Lead" }]), [["lead", 3], ["builder", 1]]);
  assert.deepEqual(roomNow({ projects: [], seats, mailOf, cardOf: (name) => CARDS[fold(name)] })[0].positions, ["Engineer", "Reviewer"]);
});

test("the workspace's own list: the open lifecycle step is named, and room counts only projects the reader may open", () => {
  const { sql } = durableSqlite();
  sql.exec("CREATE TABLE ws_lifecycle_asks (path TEXT, step TEXT, step_name TEXT, owner TEXT, since INTEGER, due INTEGER)");
  sql.exec("INSERT INTO ws_lifecycle_asks VALUES ('projects/backlog/p/about.md', 'x', 'wrong', 'x', 1, NULL), ('projects/backlog/p/lifecycle.csv', 'code', 'Build it', 'Builder', 1, NULL)");
  const props = { "projects/backlog/p/about.md": { status: "backlog" }, "projects/q/about.md": { status: "in progress", assignee: "Builder" }, "projects/hidden/about.md": { status: "in progress", assignee: "Builder" } };
  const byName = (name) => (mailOf(name) === null ? null : { ...CARDS[mailOf(name)], slug: mailOf(name), props: { ...CARDS[mailOf(name)].props, mail_name: mailOf(name) } });
  const watch = stallWatch(appDb(sql), {
    rows: { filesUnder: () => Object.keys(props).map((path, i) => ({ path, noteId: `n${i}` })), byNoteId: () => null }, noteText: () => null,
    facts: { props: ({ paths }) => ({ props: paths.map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: props[path] }) })) }) },
    bots: () => ({ cardOf: byName, cardOfMail: byName }), inbox: () => null, sees: () => true, tell() {}, projectsRoot: () => "projects", areasRoot: () => "areas",
    ladderNow: () => () => LADDER, seats: () => [{ id: "pos-1", title: "Engineer", kind: "bot", actor: "builder" }], now: () => T0,
  });
  const [item] = watch.owned("lead", (path) => !path.includes("hidden"), T0);
  assert.equal(item.ask, triageAsk({ name: "Build it", owner: "Builder" }));
  assert.match(item.ask, /open lifecycle step, Build it \(Builder\)/);
  assert.deepEqual(item.room, [{ bot: "builder", positions: ["Engineer"], room: 3 }]);
  // Whose turn each is, for the limits on one nobody moves: not one put off, or not to be looked at yet (`projectLimits.js`).
  Object.assign(props, { "projects/off/about.md": { status: "parked", assignee: "Builder" }, "projects/backlog/later/about.md": { status: "backlog", assignee: "Builder", look_again: "2026-12-29" }, "projects/new/about.md": { status: "backlog", assignee: "Some Thread" } });
  assert.deepEqual(watch.held(T0).map(({ path, holder, triage, waiting }) => [path.split("/").at(-2), holder, triage, waiting]), [["p", "lead", true, true], ["q", "builder", false, false], ["hidden", "builder", false, false], ["new", "some-thread", false, true]]);
});

test("the chain of owners and the chart are read once in five minutes, not once a check-in, then read again", () => {
  const reads = { ladder: 0, seats: 0 };
  let first = "lead";
  const card = (name) => (mailOf(name) === null ? null : { ...CARDS[mailOf(name)], slug: mailOf(name), props: { ...CARDS[mailOf(name)].props, mail_name: mailOf(name) } });
  const watch = stallWatch(appDb(durableSqlite().sql), {
    rows: { filesUnder: () => ["a", "b"].map((name) => ({ path: `projects/${name}/about.md`, noteId: name })), byNoteId: () => null }, noteText: () => null,
    facts: { props: ({ paths }) => ({ props: paths.map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: { status: "backlog" } }) })) }) },
    bots: () => ({ cardOf: card, cardOfMail: card }), inbox: () => null, sees: () => true, tell() {}, projectsRoot: () => "projects", areasRoot: () => "areas",
    ladderNow: () => { reads.ladder++; const held = first; return () => [held]; }, seats: () => (reads.seats++, []), now: () => T0,
  });
  const held = (bot, at) => watch.owned(bot, () => true, at).length;
  assert.deepEqual([held("lead", T0), held("builder", T0 + 1), held("lead", T0 + CHAIN_MS - 1)], [2, 0, 2]);
  assert.deepEqual(reads, { ladder: 1, seats: 1 });
  first = "builder";
  assert.deepEqual([held("lead", T0 + CHAIN_MS), held("builder", T0 + CHAIN_MS)], [0, 2]);
  assert.deepEqual(reads, { ladder: 2, seats: 2 });
});

test("a project somebody else holds is theirs until it is finished or given back, never passed along step by step", async () => {
  const props = { status: "in progress", owner: "lead", assignee: "builder" };
  const [item] = ownedProjects({ projects: () => [{ path: "projects/p/about.md" }], propsAt: () => props, textOf: () => null, isBot: (name, bot) => fold(name) === bot, updatedAt: () => 0 }, "lead", () => true, T0);
  const [task] = await workTasks("lead", { items: [], projects: [item] });
  assert.deepEqual([item.blocker.doneWhen, task.blocker.doneWhen], ["the assignee finishes it or gives it back", "the assignee finishes it or gives it back"]);
});
