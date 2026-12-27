/**
 * What each project's bot runs used (`src/workspaceStore/projectUse.js`): a start names its projects, the run's row keeps
 * them, and each model answer is counted on them. The attacks: a name that is no project's, a report sent twice, a count
 * that says it is the gateway's own when it isn't, and a run somebody else's words try to put on a project.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { addRun, addUse, isUse, projectDays, projectsOf, usedFor } from "../src/workspaceStore/projectUse.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { setup, turnOf } from "./machineBotHelpersWorld.mjs";

const NOW = Date.parse("2026-12-27T17:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const tokens = { fresh: 90, cacheWrite: 30, cacheRead: 600, output: 12 };

test("only a project's folder name or id is kept, each once and five at most", () => {
  assert.deepEqual(projectsOf(["org-app", "org-app", "SUPA-12", "CRYSTAL-CARE-3", "../x", "Has Spaces", "", 7, null, "a".repeat(81)]), ["org-app", "SUPA-12", "CRYSTAL-CARE-3"]);
  assert.equal(projectsOf(["a", "b", "c", "d", "e", "f"]).length, 5);
  for (const none of [undefined, null, "org-app", { 0: "org-app" }]) assert.deepEqual(projectsOf(none), []);
});

test("a run for several projects is shared evenly, so a day adds up to what was used", () => {
  const { sql } = durableSqlite();
  const use = { projects: ["one", "two", "three"], part: "helper", ...tokens };
  addRun(sql, { kind: "helper", projects: use.projects }, NOW);
  addUse(sql, use, 3_000_000, NOW);
  const rows = projectDays(sql);
  assert.deepEqual(rows.map(({ project, runs }) => [project, runs]), [["one", 1], ["three", 1], ["two", 1]]);
  const sum = (name) => rows.reduce((total, row) => total + row[name], 0);
  assert.deepEqual([sum("fresh"), sum("cached"), sum("output"), sum("usd")], [120, 600, 12, 3]);
});

test("a bot's own turn is a part of its own, and work that names no project is under no name", () => {
  const { sql } = durableSqlite();
  addUse(sql, { ...usedFor({ kind: "helper", turn: { id: "t" } }), ...tokens }, 1, NOW);
  addUse(sql, { ...usedFor({ kind: "bot" }), ...tokens }, 1, NOW);
  addUse(sql, { ...usedFor({ kind: "helper" }), ...tokens }, 1, NOW);
  assert.deepEqual(projectDays(sql).map(({ project, part, answers }) => [project, part, answers]), [["", "helper", 1], ["", "turn", 2]]);
});

test("days older than the ones kept go when a run starts", () => {
  const { sql } = durableSqlite();
  addRun(sql, { kind: "helper" }, NOW - 40 * DAY);
  addRun(sql, { kind: "helper" }, NOW - 30 * DAY);
  addRun(sql, { kind: "helper" }, NOW);
  assert.deepEqual(projectDays(sql).map(({ day }) => day), ["2026-11-27", "2026-12-27"]);
});

test("a count that isn't whole tokens is not one", () => {
  const use = { projects: [], part: "helper", ...tokens };
  assert.equal(isUse(use), true);
  for (const bad of [null, {}, { ...use, part: "other" }, { ...use, fresh: -1 }, { ...use, output: 1.5 }, { ...use, cacheRead: 1e12 }, { ...use, projects: "org-app" }]) assert.equal(isUse(bad), false);
});

test("a helper's start keeps its projects on the run's row and counts the run, and a start with bad names still starts", async () => {
  const { sql } = durableSqlite();
  const { w, ask, helper } = await setup({ sql });
  const first = await ask("assign", helper({ projects: ["org-app", "../nobody"] }));
  assert.equal(first.ok, true);
  assert.deepEqual(w.machines.run(first.runId).projects, ["org-app"]);
  // Asked again it is the same run, counted once.
  assert.equal((await ask("assign", helper({ projects: ["another"] }))).runId, first.runId);
  // A further part of the same work is the same run.
  assert.equal((await ask("assign", helper({ part: 2, projects: ["org-app"] }))).ok, true);
  const second = await ask("assign", helper({ jobId: "thread_2", projects: "org-app" }));
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(w.machines.run(second.runId).projects, undefined);
  assert.deepEqual(projectDays(sql).map(({ project, part, runs }) => [project, part, runs]), [["", "helper", 1], ["org-app", "helper", 1]]);
});

test("a count that can't be kept never stops a run", async () => {
  const { w, ask, helper } = await setup({ sql: { exec: () => { throw new Error("full"); } } });
  const said = await ask("assign", helper({ projects: ["org-app"] }));
  assert.equal(said.ok, true);
  assert.notEqual(w.machines.run(said.runId).state, "ended");
});

test("a bot's own turn is counted as a turn", async () => {
  const { sql } = durableSqlite();
  const { ask } = await setup({ sql, notes: {}, mac: { bots: "mine" } });
  const said = await ask("assign", turnOf());
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.deepEqual(projectDays(sql).map(({ part, runs }) => [part, runs]), [["turn", 1]]);
});
