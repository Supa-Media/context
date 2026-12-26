// A project nobody moves goes up to its holder's manager until its note is saved (`src/workspaceStore/projectLimits.js`,
// SUPA-473). Made-up bots and projects.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `still` made always true, or `offline` dropped from `run` → "nothing goes up" fails.
//  2. the climb stopped at the first seat, or tried from one of a bot's seats only → "a manager who is offline too" and
//     "above a person's seat" fail.
//  3. the delete dropped from `saved` → "a save gives it back" fails; `written ||` dropped in `aboutSaved.js` → the same.
//  4. `paths.includes` dropped from `left` → "left twice" fails; the `atRest` call dropped from `workWake.js` → the same.
//  5. `BOUNCES` ignored → "there and back" fails.
//  6. `raised?.to` dropped from `ownedProjects.js` → "an offline bot's project" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { aboutRowsChanged, aboutSaved } from "../src/workspaceStore/aboutSaved.js";
import { ownedProjects } from "../src/workspaceStore/ownedProjects.js";
import { projectHolders } from "../src/workspaceStore/projectHolders.js";
import { BOUNCES, BOUNCE_MS, LIMIT_MS, projectLimits } from "../src/workspaceStore/projectLimits.js";
import { REST_MS, workWake } from "../src/workspaceStore/workWake.js";

const T0 = Date.parse("2026-12-25T18:00:00Z");
const MIN = 60_000;
const PATH = "projects/p/about.md";
const seat = (actor, parent) => ({ id: `seat-${actor}`, kind: "bot", actor, parent: parent && `seat-${parent}` });
const SEATS = [seat("worker", "lead"), seat("checker", "lead"), seat("lead", "chief"), seat("chief", null)];

function world({ assignee = "worker", status = "in progress", seats = SEATS, assistants = {} } = {}) {
  const { sql } = durableSqlite();
  const w = { clock: T0, props: { status, builder: "worker", owner: "chief", assignee }, checks: {}, soon: [], on: true, at: T0, assistants };
  const now = () => w.clock;
  const isBot = (name) => seats.some((each) => each.kind === "bot" && each.actor === name);
  const rows = { byNoteId: () => ({ noteId: "n1", path: PATH, at: w.at }), byPath: () => ({ noteId: "n1" }) };
  const holders = projectHolders(sql, { facts: { props: () => ({ props: [{ props: JSON.stringify({ properties: w.props }) }] }) }, projectsRoot: () => "projects", now });
  const limits = projectLimits(sql, {
    held: holders.held, savedAt: () => w.at, active: () => w.props.status === "in progress", isBot, lastCheck: (bot) => w.checks[bot] ?? null,
    seats: () => seats, seatBot: (each) => (each.kind === "bot" ? (each.actor ?? null) : (w.assistants[each.actor] ?? null)), soon: (bot) => w.soon.push(bot), enabled: () => w.on, now,
  });
  const store = { projectHandoff: true, projectHolders: holders, projectLimits: limits, rows, lifecycleAsks: { treeChanged() {} } };
  return Object.assign(w, {
    sql, limits, store,
    /** The note saved: its bytes, then its row. */
    save(props = {}) {
      Object.assign(w.props, props);
      w.at = w.clock;
      aboutSaved(store, "notes/n1.md");
      aboutRowsChanged(store, { paths: [PATH] });
    },
    tick: (ms) => (w.clock += ms),
    /** Who holds it in the work lists, and what they are asked. */
    held() {
      const found = SEATS.map(({ actor }) => [actor, ownedProjects({ projects: () => [{ path: PATH, noteId: "n1" }], propsAt: () => w.props, textOf: () => null, isBot: (name, bot) => name === bot, raisedFor: limits.raisedNow(), updatedAt: () => 0 }, actor, () => true, w.clock)[0]]);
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

test("nothing goes up from a bot that checks in, one that never did, a fresh pass, a person, a project put off, or while off", () => {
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
  const w = world({ assignee: "nora" });
  w.save();
  w.checks = { nora: T0 };
  w.tick(3 * LIMIT_MS);
  w.limits.run();
  assert.deepEqual(w.soon, []);
  assert.equal(w.limits.wake(), null, "no bot holds one, so nothing is looked over");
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

test("above a person's seat it is their assistant's, then the next person's up; any seat a bot holds can lead there", () => {
  const person = (actor, parent) => ({ ...seat(actor, parent), kind: "human" });
  const chart = [person("nora", null), person("omar", "nora"), { ...seat("empty", "omar"), actor: null }, seat("worker", "empty"), seat("aide", "nora"), seat("chief", "nora")];
  const after = (assignee, assistants, seats = chart) => {
    const w = world({ assignee, seats, assistants });
    w.save();
    w.tick(2 * LIMIT_MS);
    w.checks = { aide: w.clock, chief: w.clock, lead: w.clock, checker: w.clock, worker: w.clock, [assignee]: T0 };
    w.limits.run();
    return w.soon;
  };
  assert.deepEqual(after("worker", { omar: "checker", nora: "aide" }), ["checker"], "past the empty seat, to that person's assistant");
  assert.deepEqual(after("worker", { nora: "aide" }), ["aide"], "a person with no assistant bot: the next person's");
  const left = world({ assignee: "aide", seats: chart, assistants: { nora: "aide" } });
  left.save();
  left.tick(2 * LIMIT_MS + MIN);
  left.checks = { aide: left.clock };
  left.limits.left("aide", [PATH]);
  assert.deepEqual(left.soon, [], "never back to the bot that left it");
  assert.deepEqual(after("aide", { nora: "aide" }, [...chart, { ...seat("aide", "chief"), id: "seat-second" }]), ["chief"], "from its other seat");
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
