// A finished project waits for whoever asked for it, and "can't" goes back to whoever passed it on (SUPA-493,
// `src/projects/object/projectFinished.js`, `projectLimits.js`, `lifecycleAsks.js`). Fake values only.
//
// Sabotage: `asker === change.from` dropped → "its own owner" fails; the `row.accepted` compare dropped → "an accepted
// line from before" fails; `why !== "cant"` dropped from `above` → "before anyone above them" fails; `kept.holder !==
// holder` dropped from `cantSaved` → "a line left behind" fails; the `cant` branch dropped from `saved` in
// `lifecycleAsks.js` → "a step its owner can't do" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { appDb } from "../src/apps/objectDb.js";
import { aboutSaved } from "../src/projects/object/projectSaved.js";
import { askOf } from "../src/workspaceStore/mailRows/asks.js";
import { lifecycleSteps } from "../src/projects/object/lifecycleAsks.js";
import { projectFinished } from "../src/projects/object/projectFinished.js";
import { projectHolders } from "../src/projects/object/projectHolders.js";
import { LOOK_MS, projectLimits } from "../src/projects/object/projectLimits.js";

const T0 = Date.parse("2026-12-27T14:00:00Z");
const PATH = "projects/p/about.md";
const BOTS = ["worker", "boss", "lead"];

function world(props) {
  const { sql } = durableSqlite();
  const w = { clock: T0, soon: [], online: () => true, props: { status: "in progress", owner: "boss", assignee: "worker", ...props } };
  const now = () => w.clock;
  const isBot = (name) => BOTS.includes(name);
  const facts = { props: () => ({ props: [{ path: PATH, props: JSON.stringify({ properties: w.props }) }] }) };
  const holders = projectHolders(appDb(sql), { props: () => w.props, projectsRoot: () => "projects", nameOf: (name) => (isBot(name) ? name : null), now });
  const soon = (bot) => w.soon.push(bot);
  const limits = projectLimits(appDb(sql), {
    held: () => (w.props.status === "finished" ? [] : [{ noteId: "n1", path: PATH, holder: w.props.assignee }]),
    holderAt: holders.holder, passedAt: holders.since, passedBy: holders.passedBy, savedAt: () => w.clock, isBot,
    lastCheck: (bot) => (w.online(bot) ? w.clock : T0 - 30 * 24 * 60 * 60 * 1000), ladder: () => ["lead"], soon, now,
  });
  const finished = projectFinished(appDb(sql), {
    pathOf: () => PATH, askerOf: (owner) => (isBot(owner) ? owner : owner ? `@${owner}` : null),
    accountOf: (handle) => (handle === "@nora" ? "acct-nora" : null), soon, now,
  });
  const store = { props: () => w.props, soon, projectHandoff: true, projectHolders: holders, projectLimits: limits, projectFinished: finished, rows: { byNoteId: () => ({ path: PATH }) }, lifecycleAsks: { treeChanged() {} } };
  const save = (change, by) => {
    w.clock += 1000;
    Object.assign(w.props, change);
    aboutSaved(store, { noteId: "n1", path: PATH }, by);
  };
  save({});
  w.soon = [];
  // The table is made by the first ask written to it.
  const kept = () => sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'ws_obligations'").toArray().length > 0;
  const owed = () => (kept() ? sql.exec("SELECT owed_by FROM ws_obligations WHERE thread = 'finished' AND receipt IS NULL").toArray().map((row) => row.owed_by) : []);
  return Object.assign(w, { sql, facts, save, owed, limits, waits: (bot, sees = () => true) => finished.rowsFor(bot, sees), raised: () => limits.raisedNow()("n1", w.props.assignee) });
}

test("a finished project is in its asker's work list, who is started, until they add their accepted line", () => {
  const w = world();
  w.save({ status: "finished" });
  const [row] = w.waits("boss");
  assert.deepEqual([row.path, row.holds, w.soon], [PATH, true, ["boss"]]);
  assert.match(row.ask, /^worker marked this finished, and you asked for it\./);
  assert.deepEqual(w.waits("worker"), []);
  assert.deepEqual(w.waits("boss", () => false), [], "a project they may not open");
  w.save({});
  assert.equal(w.waits("boss").length, 1, "a save that says nothing of it");
  w.save({ accepted: "boss" });
  assert.deepEqual(w.waits("boss"), []);
});

test("sent back, it leaves the list; finished again, it waits again, whatever an accepted line from before says", () => {
  const w = world({ accepted: "boss" });
  w.save({ status: "finished" });
  w.save({});
  assert.equal(w.waits("boss").length, 1, "the line was there before it was finished");
  w.save({ status: "in progress" });
  assert.deepEqual(w.waits("boss"), []);
  w.save({ status: "finished" });
  assert.equal(w.waits("boss").length, 1);
});

test("one its own owner finished, or that has no owner here, waits for nobody", () => {
  for (const owner of ["worker", undefined]) {
    const w = world({ owner });
    w.save({ status: "finished" });
    assert.deepEqual([w.soon, w.waits("worker"), w.owed()], [[], [], []]);
  }
});

test("a person who asked has it to accept, and not when they finished it in the app themselves", () => {
  const w = world({ owner: "nora" });
  w.save({ status: "finished" }, { saver: "acct-nora", own: true });
  assert.deepEqual(w.owed(), ["@nora"], "saved by an AI client of theirs");
  const ctx = { sql: w.sql, page: true, store: { facts: w.facts }, comments: new Map([["n1", []]]), reader: { actors: ["@nora"], botNamed: () => null }, uses() {}, id: (value) => value };
  const row = { ref: 1, source: "comment", note_id: "n1", thread: "finished", owed_by: "@nora", power: null, via: "holder", opened_at: T0, due_at: null };
  const ask = askOf(ctx, { path: PATH, seat: null }, row, w.clock);
  assert.deepEqual([ask.interaction.source, ask.interaction.next], ["project", "accept"]);
  assert.deepEqual([ask.key, ask.answer, ask.answered_by, ask.excerpt, ask.waiting_on], ["finished", "done", "worker", "marked it finished", null]);
  w.save({ status: "in progress" });
  assert.deepEqual(w.owed(), []);
  w.save({ status: "finished" }, { saver: "acct-nora", own: false });
  assert.deepEqual(w.owed(), []);
});

test("can't goes back to the bot that passed it, before anyone above them, with why", () => {
  const w = world({ assignee: "boss" });
  w.save({ assignee: "worker" });
  w.save({ cant: "No access to the shop's books" });
  assert.equal(w.raised().to, "boss");
  assert.match(w.raised().ask, /^worker can't do this: "No access to the shop's books"\. Set assignee to the bot that will carry it to the end and ask/);
  assert.equal(w.soon.at(-1), "boss");
});

test("a line left behind says nothing of the next holder, and taking it out ends it", () => {
  const w = world({ assignee: "boss" });
  w.save({ assignee: "worker" });
  w.save({ cant: "No access" });
  w.save({ assignee: "lead" });
  assert.equal(w.raised(), null);
  w.save({ cant: "Not mine either" });
  assert.equal(w.raised().ask.startsWith("lead can't do this"), true);
  w.save({ cant: undefined });
  assert.equal(w.raised(), null);
});

test("said while nobody above is online, it goes up at the next look that finds somebody", () => {
  const w = world();
  w.online = (bot) => bot === "worker";
  w.save({ cant: "No access" });
  assert.equal(w.raised(), null);
  w.online = () => true;
  w.clock += LOOK_MS;
  w.limits.run();
  assert.equal(w.raised().to, "lead");
});

test("a step's can't reads as blocked, and is known from a block", () => {
  const steps = lifecycleSteps("id,step,owner,state\na,Build,worker,can't\nb,Check,lead,can’t\nc,Ship,lead,blocked\n");
  assert.deepEqual(steps.map(({ state, cant }) => [state, cant]), [["blocked", true], ["blocked", true], ["blocked", undefined]]);
});
