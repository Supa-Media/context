// Mail about finished projects closing itself on a bot's check-in (`src/workspaceStore/asks/finishedAsks.js`, SUPA-325),
// through the gateway's own door and a real workspace object. Every person, bot, project and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted): the time, a person's line or the approval not asked in
// `finishedWork.js`, or whose ask it is in `finishedAsks.js` → "never" fails; the reopens → "opened again" fails; `quiet`
// not read in `closeAsks.js` → the first case fails; the sheets asked for in `projectsNamed.js` → "without its lifecycle sheet" fails.
// `ids` not passed on in `projectsNamed.js` → "only the projects an ask names" fails.
// `MAX_FINISHED` put back to 10 → "more than ten" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { reopenAsks } from "../src/asks/reopenAsks.js";
import { projectPlaces, projectsNamed } from "../src/projects/object/projectsNamed.js";
import { finishedWork } from "../src/workspaceStore/asks/finishedWork.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const BOTS = "inbox/mail/direct/pos-2--pos-3.md";
const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const HOUR = 60;
const ago = (minutes) => new Date(Math.floor(Date.now() / 60_000) * 60_000 - minutes * 60_000).toISOString();
const ask = (topic, { hours = 4, from = "atlas", to = "role:pos-3", ...more } = {}) => ({ at: ago(hours * HOUR + topic.length), from, to, text: `[topic: ${topic}] Please check it.`, mailKind: "ask", ...more });

/** The object with Projects' own answer to where an ID is made from `projectList`. */
const asking = ({ sql, facts }, projectList) => ({ sql, facts: { props: facts.props.bind(facts) }, apps: { named: projectsNamed, places: projectPlaces({ projectList }) } });

/** A workspace with these projects, each saved an hour ago, and `asks` between Atlas and Birch. */
async function office(asks, { projects = { "ORG-1": "finished", "ORG-2": "in progress" }, others = {}, settings } = {}) {
  const w = await actWorld({ settings });
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  for (const [id, status] of Object.entries(projects)) {
    const path = `areas/${id.toLowerCase()}/about.md`;
    await w.put(path, `---\nid: ${id}\nstatus: ${status}\n---\n\n# ${id}\n`);
    w.team.rows.put([{ ...w.team.rows.byPath(path), at: Date.now() - HOUR * 60_000 }]);
  }
  // The ids this workspace gives its projects, as its own counter keeps them (`projectIdFacts.js`).
  w.team.sql.exec("INSERT OR REPLACE INTO ws_project_ids (k, v) VALUES ('label:ORG', 1)");
  if (asks.length > 0) await w.put(BOTS, mailNote("Builder and Reviewer", asks));
  for (const [path, lines] of Object.entries(others)) await w.put(path, mailNote("Mail", lines));
  const woken = [];
  const wake = w.team.botMail.wake;
  w.team.botMail.wake = (bot, message) => (woken.push(bot), wake(bot, message));
  const states = (path = BOTS) => Object.fromEntries(threads.threadsOf(mail.parseMail(w.textAt(path)).events).map((each) => [each.topic, each.state]));
  const checkIn = async (who, bot, more = {}) => (await w.bind(who, bot), await w.tool(`${who}Ai`, "orient", { for: bot, check: true, context: "@team", ...more }));
  return { ...w, woken, states, checkIn };
}

test("the bot an ask waits on closes it once its project is finished, says why, and wakes nobody", async () => {
  const w = await office([ask("ORG-1 notes"), ask("ORG-2 notes"), ask("Paint")]);
  await w.checkIn("kim", "birch", { work: true });
  assert.deepEqual(w.states(), { "ORG-1 notes": "closed", "ORG-2 notes": "waiting", Paint: "waiting" });
  const last = w.lines(BOTS).at(-1);
  assert.deepEqual([last.from, last.mailKind, last.text], ["birch", "close", "ORG-1 is finished. Reopen this if it's still needed."]);
  assert.deepEqual(w.woken, []);
});

test("the bot that asked closes its own too, one on a person included", async () => {
  const w = await office([ask("ORG-1 notes")], { others: { [PAIR]: [ask("ORG-1 colours", { to: "role:pos-1" })] } });
  await w.checkIn("kim", "atlas");
  assert.equal(w.states()["ORG-1 notes"], "closed");
  assert.equal(w.states(PAIR)["ORG-1 colours"], "closed");
  assert.deepEqual(w.woken, []);
});

test("never: a person's own line, an ask made since, one naming an open project, or somebody else's", async () => {
  const w = await office(
    [ask("ORG-1 broke", { hours: 0 }), ask("ORG-1 and ORG-2"), ask("ORG-9 notes")],
    { others: { [PAIR]: [ask("ORG-1 mine", { from: "@nora", to: "role:pos-2" })] } },
  );
  await w.checkIn("kim", "atlas");
  await w.checkIn("nora", "birch");
  assert.deepEqual(new Set(Object.values(w.states())), new Set(["waiting"]));
  assert.equal(w.states(PAIR)["ORG-1 mine"], "waiting");
  const other = await office([], { others: { [PAIR]: [ask("ORG-1 colours", { to: "role:pos-1" })] } });
  await other.checkIn("kim", "birch");
  assert.equal(other.states(PAIR)["ORG-1 colours"], "waiting", "neither asked by Birch nor on it");
});

test("whether a project is finished is known without its lifecycle sheet", async () => {
  const w = await office([ask("ORG-1 notes")]);
  const [{ id }] = w.team.sql.exec("SELECT id FROM ws_mail_threads WHERE topic = 'ORG-1 notes'").toArray();
  const { facts } = w.team;
  const answers = [];
  const over = finishedWork(asking(w.team, (...args) => (answers.push(facts.projectList(...args)), answers.at(-1))), () => true)(id);
  assert.deepEqual(over, ["ORG-1"]);
  assert.equal(answers.length, 1);
  assert.equal(answers[0].index.answered, "index");
  assert.deepEqual(answers[0].projects.filter((project) => "lifecycle" in project), []);
});

test("only the projects an ask names are read, and the whole list once where the index can't answer", async () => {
  const w = await office([ask("ORG-1 notes"), ask("ORG-3 notes")], { projects: { "ORG-1": "finished", "ORG-2": "finished", "ORG-3": "finished" } });
  const idOf = (topic) => w.team.sql.exec("SELECT id FROM ws_mail_threads WHERE topic = ?", topic).toArray()[0].id;
  const { facts } = w.team;
  const look = (projectList) => {
    const answers = [];
    const over = finishedWork(asking(w.team, (asked, sees) => (answers.push(projectList(asked, sees)), answers.at(-1))), () => true);
    return { said: ["ORG-1 notes", "ORG-3 notes"].map((topic) => over(idOf(topic))), read: answers.map(({ projects }) => projects.map(({ id }) => id)) };
  };
  assert.deepEqual(look((...asked) => facts.projectList(...asked)), { said: [["ORG-1"], ["ORG-3"]], read: [["ORG-1"], ["ORG-3"]] });
  assert.deepEqual(look((asked, sees) => facts.projectList({ ...asked, index: "off" }, sees)), { said: [["ORG-1"], ["ORG-3"]], read: [["ORG-1", "ORG-2", "ORG-3"]] });
  // A project this reader can't open says nothing, by its id either.
  assert.deepEqual(facts.projectList({ index: "serve", sheets: false, ids: ["ORG-1"] }, (path) => !path.includes("org-1")).projects, []);
});

test("opened again it stays open", async () => {
  const w = await office([ask("ORG-1 notes")]);
  await w.checkIn("kim", "birch");
  const [{ id }] = w.team.sql.exec("SELECT rowid AS id FROM ws_obligations WHERE receipt IS NOT NULL").toArray();
  // By the bot that asked: a person's own line in the thread would keep it open too.
  await w.closeAs("kim", "atlas", { asks: [`ob-${id}`], reason: "Still broken" }, reopenAsks);
  assert.equal(w.states()["ORG-1 notes"], "waiting");
  // Even once the finished project's sheet is saved again.
  w.team.rows.put([{ ...w.team.rows.byPath("areas/org-1/about.md"), at: Date.now() + HOUR * 60_000 }]);
  await w.checkIn("kim", "birch");
  assert.equal(w.states()["ORG-1 notes"], "waiting");
});

test("attack: a reader who may not write closes nothing, and the switch stops it", async () => {
  const w = await office([ask("ORG-1 notes")]);
  await w.checkIn("lee", "birch");
  assert.equal(w.states()["ORG-1 notes"], "waiting");
  const off = await office([ask("ORG-1 notes")], { settings: { CONTEXT_ASK_RULES: "off" } });
  await off.checkIn("kim", "birch");
  assert.equal(off.states()["ORG-1 notes"], "waiting");
});

test("more than ten close on one check-in, so the rest are not listed to the bot again", async () => {
  const w = await office(Array.from({ length: 14 }, (_, i) => ask(`ORG-1 note ${i}`, { hours: 4 + i })));
  await w.checkIn("kim", "birch", { work: true });
  assert.deepEqual(Object.values(w.states()), Array(14).fill("closed"));
});

test("withdraw old approval requests without a vote or wake, even in four-message mode", async () => {
  const w = await office([ask("ORG-1 yes", { approval: true }), ask("ORG-2 brief", { approval: true }), ask("ORG-3 new approval", { approval: true, hours: 0 })],
    { projects: { "ORG-1": "finished", "ORG-2": "backlog", "ORG-3": "parked" }, settings: { CONTEXT_FOUR_MESSAGES: "on" } });
  await w.checkIn("kim", "atlas");
  assert.deepEqual(w.states(), { "ORG-1 yes": "closed", "ORG-2 brief": "closed", "ORG-3 new approval": "waiting" });
  assert.match(w.textAt(BOTS), /Closed without an answer: Withdrawn/);
  assert.deepEqual(w.woken, []);
});
