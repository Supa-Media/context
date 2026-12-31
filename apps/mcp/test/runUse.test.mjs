/**
 * What each project's bot runs used (`src/workspaceStore/runUse.js`): a start names its projects, the run's row keeps
 * them, and each model answer is counted on them. The attacks: a name that is no project's, a report sent twice, a count
 * that says it is the gateway's own when it isn't, and a run somebody else's words try to put on a project.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { addRun, addUse, cacheHours, isUse, projectDays, projectsOf, UNNUMBERED, usedFor } from "../src/workspaceStore/runUse.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { objectOf } from "./texBotsWorld.mjs";
import { setup, turnOf } from "./machineBotHelpersWorld.mjs";

const NOW = Date.parse("2026-12-27T17:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const tokens = { fresh: 90, cacheWrite: 30, cacheRead: 600, output: 12 };

/** What Projects answers a start with (`serverWatch.test.mjs` asks the real one): two numbered folders. */
const facts = { idsOfFolders: (slugs) => [["org-app", "SUPA-7"], ["org-app", "supa-07"], ["old-work", "SUPA-3"], ["unnumbered", null]].filter(([slug]) => slugs.includes(slug)) };

test("a project is kept by its id, however it is named, each once and five at most", () => {
  assert.deepEqual(projectsOf(facts, ["org-app", "SUPA-7", "old-work", "CRYSTAL-CARE-3", "../x", "Has Spaces", "", 7, null, "a".repeat(81)]), ["SUPA-7", "SUPA-3", "CRYSTAL-CARE-3"]);
  assert.deepEqual(projectsOf(facts, ["unnumbered", "nowhere"]), [UNNUMBERED]);
  assert.equal(projectsOf(facts, ["A-1", "A-2", "A-3", "A-4", "A-5", "A-6"]).length, 5);
  for (const none of [undefined, null, "org-app", { 0: "org-app" }]) assert.deepEqual(projectsOf(facts, none), []);
  // No app numbers folders here.
  assert.deepEqual(projectsOf({}, ["org-app", "SUPA-7"]), [UNNUMBERED, "SUPA-7"]);
});

test("Projects finds a folder's id where it is now: open, in the backlog or archived", async () => {
  const { store, put, settle } = await objectOf("ws_fake");
  const at = { "org-app": "projects/org-app", waiting: "projects/backlog/waiting", old: "archive/projects/old", older: "archive/projects/backlog/older" };
  const slugs = Object.keys(at);
  for (const [n, slug] of slugs.entries()) await put(30 + n, `${at[slug]}/about.md`, `---\nid: WS-${n + 1}\nstatus: in progress\n---\n`);
  await put(40, "projects/unnumbered/about.md", "---\nstatus: in progress\n---\n");
  await settle();
  store.facts.projectIdNext({ label: "WS" });
  assert.deepEqual(projectsOf(store.facts, slugs), ["WS-1", "WS-2", "WS-3", "WS-4"]);
  assert.deepEqual(projectsOf(store.facts, ["unnumbered", "org-app"]), [UNNUMBERED, "WS-1"]);
});

test("Projects looks in the folder that does the projects job, whatever it is called", async () => {
  const { store, put, settle } = await objectOf("ws_fake");
  store.rows.put([{ id: "g-work", path: "1-projects", kind: "folder", at: 1 }]);
  await put(30, "1-projects/org-app/about.md", "---\nid: WS-1\nstatus: in progress\n---\n");
  await settle();
  store.facts.projectIdNext({ label: "WS" });
  assert.equal(store.facts.jobs({}, null, () => true).jobs.projects, "1-projects");
  assert.deepEqual(projectsOf(store.facts, ["org-app"]), ["WS-1"]);
});

test("a run for several projects is shared evenly, so a day adds up to what was used", () => {
  const { sql } = durableSqlite();
  const use = { projects: ["A-1", "A-2", "A-3"], part: "helper", ...tokens };
  addRun(sql, { kind: "helper", projects: use.projects }, NOW);
  addUse(sql, use, 3_000_000, NOW);
  const rows = projectDays(sql);
  assert.deepEqual(rows.map(({ project, runs }) => [project, runs]), [["A-1", 1], ["A-2", 1], ["A-3", 1]]);
  const sum = (name) => rows.reduce((total, row) => total + row[name], 0);
  assert.deepEqual([sum("fresh"), sum("cached"), sum("output"), sum("usd")], [120, 600, 12, 3]);
});

test("a bot's own turn is the bot's cost whatever it names, and work that names no project is under no name", () => {
  const { sql } = durableSqlite();
  addUse(sql, { ...usedFor({ kind: "helper", turn: { id: "t" } }), ...tokens }, 1, NOW);
  addUse(sql, { ...usedFor({ kind: "bot", projects: ["A-1"] }), ...tokens }, 1, NOW);
  addUse(sql, { ...usedFor({ kind: "bot", projects: ["A-1"] }), ...tokens }, 1, NOW, "card-1");
  addRun(sql, { kind: "bot" }, NOW, "card-2");
  addUse(sql, { ...usedFor({ kind: "helper" }), ...tokens }, 1, NOW);
  assert.deepEqual(projectDays(sql).map(({ project, part, answers }) => [project, part, answers]), [["", "helper", 1], ["", "turn", 2], ["bot:card-1", "turn", 1], ["bot:card-2", "turn", 0]]);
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
  const { w, ask, helper } = await setup({ sql, objectFacts: facts });
  const first = await ask("assign", helper({ projects: ["org-app", "../nobody"] }));
  assert.equal(first.ok, true);
  assert.deepEqual(w.machines.run(first.runId).projects, ["SUPA-7"]);
  // Asked again it is the same run, counted once.
  assert.equal((await ask("assign", helper({ projects: ["another"] }))).runId, first.runId);
  // A further part of the same work is the same run.
  assert.equal((await ask("assign", helper({ part: 2, projects: ["org-app"] }))).ok, true);
  const second = await ask("assign", helper({ jobId: "thread_2", projects: "org-app" }));
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(w.machines.run(second.runId).projects, undefined);
  assert.deepEqual(projectDays(sql).map(({ project, part, runs }) => [project, part, runs]), [["", "helper", 1], ["SUPA-7", "helper", 1]]);
});

test("a count that can't be kept never stops a run", async () => {
  const { w, ask, helper } = await setup({ sql: { exec: () => { throw new Error("full"); } } });
  const said = await ask("assign", helper({ projects: ["org-app"] }));
  assert.equal(said.ok, true);
  assert.notEqual(w.machines.run(said.runId).state, "ended");
  assert.equal(w.machines.run(said.runId).projects, undefined, "nor does a look at the projects that failed");
});

test("a bot's run on a computer that isn't a turn or a helper counts as that bot's own", async () => {
  const { sql } = durableSqlite();
  const { w, env } = await setup({ sql });
  const run = w.assignment("mac_nora", { kind: "bot", bot: { ownerId: "user_nora", name: "ledger" }, folder: "@work", chat: undefined, fromOwner: undefined, askerId: undefined });
  const said = await (await env.WORKSPACE_STORE.get().fetch(new Request("https://store.internal/", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.machine.assign" })) }, body: JSON.stringify(run) }))).json();
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.deepEqual(projectDays(sql).map(({ project, part, runs }) => [project, part, runs]), [["bot:id of bots/ledger/about.md", "turn", 1]]);
});

test("a bot's own turn is counted as a turn", async () => {
  const { sql } = durableSqlite();
  const { w, ask } = await setup({ sql, notes: {}, mac: { bots: "mine" } });
  const said = await ask("assign", turnOf());
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.equal(typeof w.machines.run(said.runId).bot, "string");
  assert.deepEqual(projectDays(sql).map(({ project, part, runs }) => [project, part, runs]), [[`bot:id of bots/${w.machines.run(said.runId).bot}/about.md`, "turn", 1]]);
});

test("an unavailable hourly counter leaves the daily record intact", () => {
  const { sql } = durableSqlite();
  const broken = { exec(query, ...values) {
    if (query.includes("ws_project_use_hours") || values.includes("ws_project_use_hours")) throw new Error("unavailable");
    return sql.exec(query, ...values);
  } };
  addUse(broken, { projects: [], part: "helper", ...tokens }, 100, NOW);
  assert.equal(cacheHours(broken), null);
  assert.equal(projectDays(broken)[0].cached, 600);
});
