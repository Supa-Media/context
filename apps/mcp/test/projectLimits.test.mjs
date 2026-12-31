// A project nobody moves goes up its ladder until its note is saved (`src/projects/object/projectLimits.js`,
// SUPA-473). Made-up bots and projects.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `still` made always true, or `offline` dropped from `run` → "nothing goes up" fails.
//  2. `offline` dropped from `raise` → "a manager who is offline too" fails; its `not` → "it never goes back".
//  3. the delete dropped from `saved` → "a save gives it back" fails; `written ||` dropped in `projectSaved.js` → the same.
//  4. `paths.includes` dropped from `left` → "left twice" fails; the `atRest` call dropped from `workWake.js` → the same.
//  5. `BOUNCES` ignored → "there and back" fails.
//  7. `touchedAt` dropped, or `AWAY_MS` read as `LIMIT_MS` → "a name that is no bot" fails; "away" never answered → the same.
//  8. `past` dropped from `raise`, or the manager's branch from `left` → "a manager that leaves it too" fails.
//  9. `triage` or `waiting` dropped from `left` → "one waiting to be assigned" fails; `idle` never set → "nothing is held" fails.
//  6. `raised?.to` dropped from `ownedProjects.js` → "an offline bot's project" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { appDb } from "../src/apps/objectDb.js";
import { aboutRowsChanged, aboutSaved } from "../src/projects/object/projectSaved.js";
import { shortWords } from "../src/workspaceStore/shortWords.js";
import { holderOf, isPutOff, ownedProjects } from "../src/projects/object/ownedProjects.js";
import { projectHolders } from "../src/projects/object/projectHolders.js";
import { AWAY_MS, BOUNCES, BOUNCE_MS, LIMIT_MS, projectLimits, raisedAsk } from "../src/projects/object/projectLimits.js";
import { REST_MS, workWake } from "../src/workspaceStore/workWake.js";

const T0 = Date.parse("2026-12-25T18:00:00Z");
const MIN = 60_000;
const PATH = "projects/p/about.md";
const BOTS = ["worker", "checker", "lead", "chief"];

test("whoever a project goes up to is asked for one bot to the end, in words the work list never cuts", () => {
  for (const why of ["cant", "answered", "offline", "left", "away", "bounced"]) {
    const ask = raisedAsk({ holder: "a-claude-project-thread-with-a-long-name", why });
    assert.match(ask, /to the bot that will carry it to the end/, why);
    assert.equal(shortWords(ask, 300), ask, `${why} is ${ask.length} characters`);
  }
});

function world({ assignee = "worker", status = "in progress" } = {}) {
  const { sql } = durableSqlite();
  const w = { clock: T0, props: { status, builder: "worker", owner: "chief", assignee }, checks: {}, soon: [], on: true, at: T0, touched: 0, ladder: ["lead", "chief"] };
  const now = () => w.clock;
  const isBot = (name) => BOTS.includes(name);
  const rows = { byNoteId: () => ({ noteId: "n1", path: PATH, at: w.at }), byPath: () => ({ noteId: "n1" }) };
  const holders = projectHolders(appDb(sql), { facts: { props: () => ({ props: [{ props: JSON.stringify({ properties: w.props }) }] }) }, projectsRoot: () => "projects", now });
  const limits = projectLimits(appDb(sql), {
    held() {
      const found = isPutOff(w.props.status) ? null : holderOf(w.props, PATH, { isKnown: isBot, ladder: () => w.ladder });
      return found === null ? [] : [{ noteId: "n1", path: PATH, holder: found.name, triage: found.triage, waiting: w.props.status === "backlog" }];
    },
    passedAt: holders.since, savedAt: () => w.at, touchedAt: () => w.touched, isBot, lastCheck: (bot) => w.checks[bot] ?? null,
    ladder: () => w.ladder, soon: (bot) => w.soon.push(bot), enabled: () => w.on, now,
  });
  const store = { projectHandoff: true, soon() {}, facts: { props: () => ({ props: [{ path: PATH, props: JSON.stringify({ properties: w.props }) }] }) }, projectHolders: holders, projectLimits: limits, rows, lifecycleAsks: { treeChanged() {} } };
  return Object.assign(w, {
    sql, limits, store,
    /** The note saved: its bytes, then its row. */
    save(props = {}) {
      Object.assign(w.props, props);
      w.at = w.clock;
      aboutSaved(store, { noteId: "n1", path: PATH });
      aboutRowsChanged(store, { paths: [PATH] });
    },
    tick: (ms) => (w.clock += ms),
    /** Who holds it in the work lists, and what they are asked. */
    held() {
      const found = BOTS.map((actor) => [actor, ownedProjects({ projects: () => [{ path: PATH, noteId: "n1" }], propsAt: () => w.props, textOf: () => null, isBot: (name, bot) => name === bot, isKnown: isBot, ladder: () => w.ladder, raisedFor: limits.raisedNow(), updatedAt: () => 0 }, actor, () => true, w.clock)[0]]);
      const mine = found.filter(([, project]) => project?.holds === true);
      assert.equal(mine.length, 1, "one holder, always");
      return { by: mine[0][0], ask: mine[0][1].ask ?? null };
    },
  });
}

test("an offline bot's project is its manager's after two hours, with why, and nobody else's", () => {
  const w = world();
  w.save();
  w.checks = { worker: T0, lead: T0 };
  w.tick(LIMIT_MS);
  w.checks.lead = w.clock;
  w.limits.run();
  assert.equal(w.held().by, "worker", "not at two hours");
  w.tick(MIN);
  w.limits.run();
  assert.deepEqual([w.held().by, w.soon], ["lead", ["lead"]]);
  assert.match(w.held().ask, /^worker holds this and has not checked in for over 2 hours\. Get it moving/);
  w.limits.run();
  assert.deepEqual(w.soon, ["lead"], "once");
});

test("nothing goes up from a bot that checks in, one that never did today, a fresh pass, a project put off, or while off", () => {
  const cases = { online: (w) => (w.checks.worker = w.clock), never: (w) => (w.checks = {}), fresh: (w) => (w.at = w.clock - MIN), off: (w) => (w.on = false), "put off": (w) => (w.props.status = "parked") };
  for (const [name, change] of Object.entries(cases)) {
    const w = world();
    w.save();
    w.checks = { worker: T0, lead: T0 + 3 * LIMIT_MS };
    w.tick(3 * LIMIT_MS);
    change(w);
    w.limits.run();
    assert.deepEqual([w.held().by, w.soon], ["worker", []], name);
  }
});

test("nothing is held: nothing is looked over, until a project is saved", () => {
  const w = world({ status: "done" });
  w.save();
  w.limits.run();
  assert.equal(w.limits.wake(), null);
  w.save({ status: "in progress" });
  assert.notEqual(w.limits.wake(), null);
});

test("a name that is no bot here keeps what it saves for, and after a quiet day it goes up, asking if they are still on it", () => {
  for (const assignee of ["nora", "Somebody's Claude project", "checker"]) {
    const w = world({ assignee });
    w.save();
    w.checks = { lead: T0 + 3 * AWAY_MS };
    w.tick(AWAY_MS);
    w.limits.run();
    assert.deepEqual(w.soon, [], `${assignee}: not at a day`);
    w.touched = w.clock;
    w.tick(AWAY_MS);
    w.limits.run();
    assert.deepEqual(w.soon, [], `${assignee}: something in its folder was saved`);
    w.tick(MIN);
    w.limits.run();
    assert.deepEqual([w.soon, w.held().by], [["lead"], "lead"], assignee);
    assert.match(w.held().ask, /does not check in here.*Find out if they are still on it/);
    w.save();
    w.limits.run();
    assert.deepEqual(w.soon, ["lead"], `${assignee}: a save gives it back`);
  }
});

test("one waiting to be assigned or started goes up from an offline owner, but not because it was left", () => {
  for (const props of [{ assignee: undefined, builder: undefined, owner: undefined, status: "backlog" }, { assignee: "lead", status: "backlog" }, { assignee: undefined, builder: undefined, owner: undefined, status: "to do" }]) {
    const w = world();
    w.save(props);
    w.checks = { lead: T0, chief: T0 + 3 * LIMIT_MS };
    w.tick(LIMIT_MS + MIN);
    w.limits.left("lead", [PATH]);
    assert.equal(w.held().by, "lead", JSON.stringify(props));
    w.limits.run();
    assert.equal(w.held().by, "chief", JSON.stringify(props));
    if (props.assignee === undefined) assert.match(w.held().ask, /Nobody holds this project/);
  }
});

test("a manager that leaves it too passes it on up, and the last one keeps it", () => {
  const w = world();
  w.ladder = ["checker", "lead", "chief"];
  w.save();
  w.tick(LIMIT_MS + MIN);
  for (const [bot, next] of [["worker", "checker"], ["checker", "lead"], ["lead", "chief"], ["chief", "chief"]]) {
    w.limits.left(bot, [PATH]);
    assert.equal(w.held().by, next);
    w.limits.left(next, [PATH]);
    assert.equal(w.held().by, next, "not before it had its two hours");
    w.tick(LIMIT_MS + MIN);
  }
});

test("a manager who is offline too is passed over, and one who goes offline later passes it on up", () => {
  const w = world();
  w.save();
  w.checks = { worker: T0, lead: T0, chief: T0 + 3 * LIMIT_MS };
  w.tick(3 * LIMIT_MS);
  w.limits.run();
  assert.equal(w.held().by, "chief");
  const later = world();
  later.save();
  later.checks = { worker: T0, lead: T0 + 2 * LIMIT_MS, chief: T0 + 5 * LIMIT_MS };
  later.tick(2 * LIMIT_MS);
  later.limits.run();
  assert.equal(later.held().by, "lead");
  later.tick(3 * LIMIT_MS);
  later.limits.run();
  assert.equal(later.held().by, "chief");
  later.checks.chief = T0;
  later.tick(3 * LIMIT_MS);
  later.limits.run();
  assert.equal(later.held().by, "chief", "nobody above: it stays");
});

test("it never goes back to the bot that left it, nor to either of two that bounced it, though they are up its ladder", () => {
  const left = world({ assignee: "lead" });
  left.save();
  left.tick(2 * LIMIT_MS + MIN);
  left.limits.left("lead", [PATH]);
  assert.equal(left.held().by, "chief");
  const alone = world({ assignee: "lead" });
  alone.ladder = ["lead"];
  alone.save();
  alone.tick(2 * LIMIT_MS + MIN);
  alone.limits.left("lead", [PATH]);
  assert.deepEqual([alone.held().by, alone.soon], ["lead", []], "nobody else above: it stays");
  const bounced = world();
  bounced.save();
  for (let i = 1; i <= BOUNCES; i += 1) bounced.save({ assignee: i % 2 ? "lead" : "worker" });
  assert.equal(bounced.held().by, "chief", "lead owns it, and is one of the two");
});

test("a save gives it back, or to whoever the manager names", () => {
  const raised = () => {
    const w = world();
    w.save();
    w.checks = { worker: T0, lead: T0 + 2 * LIMIT_MS };
    w.tick(2 * LIMIT_MS);
    w.limits.run();
    assert.equal(w.held().by, "lead");
    return w;
  };
  const same = raised();
  same.save();
  same.limits.run();
  assert.equal(same.held().by, "worker");
  const other = raised();
  other.save({ assignee: "checker", ask: "Test it" });
  assert.deepEqual(other.held(), { by: "checker", ask: "Test it" });
});

test("a bot that left a project twice loses it, but not one it could not have moved or that was saved meanwhile", async () => {
  const w = world();
  w.save();
  let projects = [PATH];
  const wake = workWake(w.sql, {
    cardOf: () => ({ props: { runs_on: "cloudflare", harness: "claude-code", daily_limit: "20" } }), statusOf: async () => ({ state: "idle", health: { ok: true } }),
    workOf: async () => ({ work: [["a", "1"]], moves: 1, plan: {}, projects }), tell: async () => ({ ok: true }), atRest: w.limits.left, now: () => w.clock,
  });
  wake.noted("worker");
  const next = async () => {
    w.clock = Math.max(w.clock, wake.wake());
    return await wake.run();
  };
  await next();
  await next();
  assert.equal(w.held().by, "worker", "woken twice, not yet left twice");
  projects = ["projects/other/about.md"];
  await next();
  assert.equal(w.held().by, "worker", "it could not have moved this one");
  projects = [PATH];
  const until = w.clock + 2 * REST_MS;
  while (w.clock < until && w.held().by === "worker") await next();
  assert.equal(w.held().by, "lead");
  assert.match(w.held().ask, /was started for it twice and left it/);
  w.save();
  w.limits.left("worker", [PATH]);
  assert.equal(w.held().by, "worker", "just saved");
});

test("three times there and back in a day goes to the manager, and starts counting again", () => {
  const pass = (w, times, apart = MIN) => {
    for (let i = 0; i < times; i += 1) {
      w.tick(apart);
      w.save({ assignee: w.props.assignee === "worker" ? "checker" : "worker" });
    }
  };
  const w = world();
  w.save();
  pass(w, BOUNCES - 1);
  assert.equal(w.held().by, "checker");
  pass(w, 1);
  assert.equal(w.held().by, "lead");
  assert.match(w.held().ask, /back and forth 3 times today, last to worker/);
  pass(w, 1);
  assert.equal(w.held().by, "checker", "its next pass stands");
  const slow = world();
  slow.save();
  pass(slow, BOUNCES + 1, BOUNCE_MS / (BOUNCES - 1));
  assert.notEqual(slow.held().by, "lead", "spread over more than a day");
});
