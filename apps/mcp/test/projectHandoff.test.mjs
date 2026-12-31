// A project being worked on is always in one bot's inbox, and waiting on another bot passes it on
// (`src/projects/object/projectHandoff.js`, `ownedProjects.js` `actingHolder`, SUPA-473). Made-up bots and projects.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `actingHolder` made to return null → "a project nobody was named for" fails; `isResting` dropped → the same.
//  2. the held-first sort dropped → "a long list" fails.
//  3. `handTo` ignored in `serveBotCheck.js`, or not carried by `store/objectBots.js` → "a held project can't be blocked on another bot" fails.
//  4. the person check dropped from `botNamed` → "a wait on a person" fails.
//  5. `workWake?.soon` dropped from `projectSaved.js` → "the bot a project is passed to" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { noCard } from "./cardRead.mjs";
import { seedSeats } from "./orgSeats.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { aboutSaved } from "../src/projects/object/projectSaved.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { MAX_OWNED, ownedProjects } from "../src/projects/rules.js";
import { handOverLine } from "../src/orient/heldWork.js";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { projectHandoffOn, refusedFor } from "../src/projects/object/projectHandoff.js";
import { serveBotCheck } from "../src/workspaceStore/serveBotCheck.js";
import { LOOK_MS, workWake } from "../src/workspaceStore/workWake.js";

const T0 = Date.parse("2026-12-25T18:00:00Z");
const HOUR = 3_600_000;
const fold = (name) => name.toLowerCase().replace(/\s+/g, "-");
const BOTS = new Map(["Worker", "Checker", "Lead"].map((name) => [fold(name), { path: `bots/nora/${fold(name)}/about.md`, props: { bot: name, mail_name: fold(name) } }]));
const cardOf = (name) => BOTS.get(fold(String(name))) ?? null;

/** What `bot` sees of `projects`, a list of front matter by path. */
const owned = (projects, bot, extra = {}) => ownedProjects({
  projects: () => Object.keys(projects).map((path) => ({ path })), propsAt: (path) => projects[path], textOf: () => null,
  isBot: (name, mail) => fold(name) === mail, isKnown: (name) => cardOf(name) !== null, updatedAt: () => 0, ...extra,
}, bot, () => true, T0);

test("a project nobody was named for is held by its builder that is a bot, else its owner, while it is worked on", () => {
  const holds = (props, bot) => owned({ "p.md": props }, bot)[0]?.holds ?? null;
  const both = { status: "in progress", owner: "Lead", builder: "Worker" };
  assert.deepEqual([holds(both, "worker"), holds(both, "lead"), holds(both, "checker")], [true, false, null]);
  assert.equal(holds({ status: "verifying", owner: "Lead", builder: "unassigned (queued)" }, "lead"), true);
  assert.equal(holds({ ...both, builder: "@nora and Worker" }, "worker"), true, "a person among the builders is passed over");
  assert.equal(holds({ ...both, assignee: "Lead" }, "worker"), false, "a named holder stands");
  for (const status of ["backlog", "parked", "Paused until Monday", "to do", undefined]) assert.equal(holds({ ...both, status }, "worker"), null, String(status));
  assert.equal(holds({ status: "in progress", owner: "@nora" }, "nora"), null, "nobody who can hold it");
});

test("a long list keeps every project the bot holds, and what is asked is shown to the holder alone", () => {
  const projects = Object.fromEntries(Array.from({ length: MAX_OWNED + 5 }, (_, i) => [`a${String(i).padStart(2, "0")}.md`, { status: "in progress", owner: "Worker", assignee: "Lead", priority: "P0" }]));
  projects["z.md"] = { status: "in progress", owner: "Worker", builder: "Checker", assignee: "Worker", ask: "Merge it", priority: "P4" };
  const list = owned(projects, "worker");
  assert.equal(list.length, MAX_OWNED);
  assert.deepEqual([list[0].path, list[0].holds, list[0].ask], ["z.md", true, "Merge it"]);
  assert.equal(owned(projects, "checker")[0].ask, undefined);
});

/** A bot's check-in through the gateway and the object's own check, over one project it holds. */
function held({ on = true, props = { status: "in progress", builder: "Worker" }, actor } = {}) {
  const { sql } = durableSqlite();
  seedSeats(sql, [{ id: "pos-4", name: "QA lead", title: "QA lead", kind: "bot", actor: "Checker" }]);
  const inbox = botInbox(sql, { now: () => T0 });
  const object = { sql, rows: null, projectHandoff: on, areaRoutines: { inbox, bots: { cardOf, cardOfMail: cardOf } }, apps: { describe: (_bot, items) => items, holder: () => null, refused: (bot, on) => refusedFor({ db: appDb(sql), projectHandoff: object.projectHandoff, bots: () => ({ cardOf, cardOfMail: cardOf }), areasRoot: () => null, ...objectPeople({ facts: null }) }, bot, on), work: (bot) => owned({ "projects/p/about.md": props }, bot) } };
  const client = { botsState() {}, botsCheck: (fields) => serveBotCheck(object, fields, () => true, { now: () => T0 }) };
  const objectBots = objectFirstBots({ client, home: "object", workspaceId: "ws_fake", scope: "team", names: [] });
  const store = { treeFacts: noCard, objectBots, actor };
  const call = async (options = {}) => {
    const answer = await botCheckAnswer(store, "worker", null, T0, async () => [{ bot: "worker", name: "Worker" }], { work: true, ...options });
    return answer.isError ? answer.content[0].text : JSON.parse(answer.content[0].text);
  };
  return {
    call,
    async block(waits) {
      const [task] = (await call()).tasks;
      return { task, answer: await call({ block: { id: task.id, version: task.version, on: waits, until: T0 + HOUR } }) };
    },
  };
}

test("a held project can't be blocked on another bot, by its name or its position's: it stays to do, with a subagent for that seat instead", async () => {
  for (const waits of ["Checker", "checker (QA)", "QA lead", "pos-4"]) {
    const w = held();
    const { task, answer } = await w.block(waits);
    assert.equal(task.disposition, "actionable");
    assert.equal(answer, handOverLine("checker"), waits);
    assert.match(answer, /^Keep it: .*stays yours.*seat_check/);
    assert.doesNotMatch(answer, /assignee/, "the project never moves to that bot");
    assert.equal((await w.call()).tasks[0].disposition, "actionable", "nothing was recorded");
  }
});

test("a wait on a person, a date or itself is still a block, and so is one on a project somebody else holds", async () => {
  for (const waits of ["@nora", "@checker", "CI on the pull request", "Worker"]) {
    const { answer } = await held().block(waits);
    assert.equal(answer.blocked, true, waits);
    assert.equal(answer.tasks[0].disposition, "waiting");
  }
  assert.equal((await held({ on: false }).block("Checker")).answer.blocked, true, "switched off");
  assert.equal((await held({ props: { status: "in progress", owner: "Worker", assignee: "Lead" } }).block("Checker")).answer.blocked, true);
  assert.deepEqual(["off", "0", undefined, "on"].map((value) => projectHandoffOn({ CONTEXT_PROJECT_HANDOFF: value })), [false, false, true, true]);
});

test("a runner's block is logged with what it waits on and what became of it, another client's is not", async () => {
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(line);
  const blocks = () => lines.splice(0).filter((line) => String(line).includes('"work_block"')).map((line) => JSON.parse(line));
  try {
    const actor = { clientId: "context_bot_runner_worker" };
    const { task } = await held({ actor }).block("@nora");
    const kept = { event: "work_block", bot: "worker", task: task.id, row: "project", waitsOn: "person", name: "@nora", until: T0 + HOUR, result: "kept" };
    assert.deepEqual(blocks(), [kept]);
    await held({ actor }).block("Checker");
    assert.deepEqual(blocks(), [{ ...kept, waitsOn: "bot", name: "Checker", result: "handed_over" }]);
    await held().block("@nora");
    assert.deepEqual(blocks(), []);
  } finally {
    console.log = log;
  }
});

test("the bot a project is passed to is looked at now, and saving it again wakes nobody", () => {
  const { sql } = durableSqlite();
  let clock = T0;
  const wake = workWake(sql, { cardOf, statusOf: async () => null, workOf: async () => ({ work: [] }), tell() {}, now: () => clock });
  wake.noted("checker");
  wake.noted("lead");
  assert.equal(wake.wake(), T0 + LOOK_MS);
  let change = { from: "worker", to: "checker" };
  const store = { projectHandoff: true, soon: wake.soon, projectHolders: { saved: () => change }, props: () => null, rows: { byNoteId: () => ({ path: "projects/p/about.md" }) }, lifecycleAsks: { treeChanged() {} } };
  const looks = () => Object.fromEntries(sql.exec("SELECT bot, look_at FROM ws_work_wakes").toArray().map((row) => [row.bot, Number(row.look_at)]));
  clock += 60_000;
  aboutSaved(store, { noteId: "n1", path: "projects/p/about.md" });
  assert.deepEqual(looks(), { checker: clock, lead: T0 + LOOK_MS + 60_000 });
  sql.exec("UPDATE ws_work_wakes SET look_at = ?", T0 + LOOK_MS);
  for (const still of [null, { from: "lead", to: "lead" }, { from: "lead", to: null }, { from: "lead", to: "nora" }]) {
    change = still;
    aboutSaved(store, { noteId: "n1", path: "projects/p/about.md" });
  }
  assert.equal(wake.wake(), T0 + LOOK_MS);
});
