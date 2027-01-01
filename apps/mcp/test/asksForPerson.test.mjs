// A person's asks in their assistant's own check-in (`src/workspaceStore/asks/forPerson.js`, `src/orient/forPeople.js`,
// SUPA-292), from the workspace object to the words the bot reads. Made-up mail only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `looked === null` dropped from `asksOf` → "leaves the inbox when it is left" fails.
//  2. `delegateOfPrincipal(...) === bot` made always true → "only the bot their card names" fails.
//  3. `each.from !== bot` dropped → "its own ask to them is not here" fails.
//  4. `judge` replaced by one that sees all → "a note it can't open" fails.
//  5. `reopened_at` dropped from `askNow` in `looks.js` → "reopening it brings it back" fails.
//  6. `leftForPerson` dropped from `positionAsks` → "once, under the person" fails on the count.
//  7. `items` left as they came in `listedOnce` → "once, under the person" fails on "never twice".
//  8. Asks `handled_by` the bot left out again in `asksOf` → "once, under the person" fails.
//  9. `looksFor` made plain `withLooks` → "names no assistant" fails.
// 11. `texAssists` made always false → "Tex on their card" and "Tex in the position" fail.
// 12. `withTexSeats` made to return its seats as they came → "Tex in the position" fails.
// 13. The direct-parent check in `texSitsFor` loosened to any depth → "a position further down" fails.
// 14. `reader.me` dropped from `assistantsOf` → "never signed a comment" fails.
// 10. `a.left - b.left` dropped from `ordered` in `mailRows/asks.js` → "what was left for them first" fails.
// 15. `walk` left out of the pages in `asksOf` → "looks the open asks up once" fails.
// 16. `openAsks` in `readAsks` kept after its `now` changed → the same case fails.
import { appDb } from "../src/apps/objectDb.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { seedChart, seedSeats } from "./orgSeats.mjs";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { asksForPeople, asksOf, MAX_FOR_PERSON } from "../src/workspaceStore/asks/forPerson.js";
import { serveAsksLeave } from "../src/workspaceStore/asks/looks.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { MAIL_ROW_OPS, serveMailRows, workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { serveMailRowAsk } from "../src/workspaceStore/mailRows/reads.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { indexPositionLine } from "../src/workspaceStore/positionMail.js";
import { serveBotCheck } from "../src/workspaceStore/serveBotCheck.js";
import { serveAsksList } from "../src/workspaceStore/asks/list.js";
import { texSitsFor } from "../src/workspaceStore/texAssistant.js";
import { noCard } from "./cardRead.mjs";

const MAIL = "inbox/mail/direct/pos-1--pos-2.md";
const NOTE = "0199a000-0000-7000-8000-000000000001";
const seat = (id, kind, actor, parent) => ({ id, kind, actor, parent, title: id, areas: [], path: `organization/positions/${id}.md` });
const card = (slug, owner = "ada") => ({ path: `bots/${owner}/${slug}/about.md`, folder: `bots/${owner}/${slug}`, slug, ownerFolder: owner, props: { bot: slug, holder: slug, belongs_to: `@${owner}` } });
const ROUTING = { hold: [] };
const SEES = { sees: () => true };

async function office({ asks = [[1, "Stall colours"], [2, "Tent"]], power = false } = {}) {
  const space = workspace();
  const seats = [seat("pos-1", "human", "acct-ada", null), seat("pos-2", "bot", "planner", "pos-1"), seat("pos-3", "bot", "helper", "pos-1")];
  // `power`: the helper's link holds Ada's mail, so what is sent to her position is routed to the helper's own queue.
  if (power) seedChart(space.sql, { mailSeats: seats, links: [{ from: "pos-3", to: "pos-1", areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["mail", "obligations"], grantedBy: "pos-1" }] });
  else seedSeats(space.sql, seats);
  const body = (more = []) => note([...asks.map(([minute, topic, from = "planner"]) => line(at(minute), from, "role:pos-1", `[topic: ${topic}] Which one?`, { kind: "ask" })), ...more]);
  await space.make(NOTE, MAIL, body());
  const people = commentPings(space.sql);
  people.learn("@ada", "acct-ada");
  people.learn("@kim", "acct-kim");
  const cards = [card("planner"), card("helper"), card("stranger", "kim")];
  const props = { "areas/people/ada.md": { kind: "person", delegate: "helper" }, "areas/people/kim.md": { kind: "person", delegate: "helper" } };
  const facts = {
    jobs: () => ({ jobs: { areas: "areas" } }),
    props: ({ paths }) => ({ props: paths.filter((path) => props[path]).map((path) => ({ path, props: JSON.stringify({ properties: props[path] }) })) }),
    projectList: () => ({ projects: [] }),
  };
  const bots = { cards: () => cards, cardOf: (name) => cards.find((each) => each.slug === name) ?? null, cardOfMail: (name) => cards.find((each) => each.slug === name) ?? null, texSits: (handle) => texSitsFor(space.sql, handle) };
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, facts, mailBots: mailBots(space.sql), areaRoutines: { bots, inbox: botInbox(space.sql, { rows: space.rows, now: () => space.clock.now, directory: () => bots, orgCore: () => (power ? ROUTING : false) }) } };
  const owed = obligations(space.sql);
  /** The note's lines as a save by the mail tool files them (`botMail.js`). */
  const file = (text) => mail.parseMail(text).events.forEach((each) => indexPositionLine(space.sql, bots, NOTE, each, { orgCore: ROUTING, now: space.clock.now, path: MAIL }));
  if (power) file(body());
  else for (const row of space.threads(NOTE)) owed.open({ source: "mail", noteId: NOTE, thread: row.id.split(":")[1], position: "pos-1", owedBy: "acct-ada", at: row.since });
  const now = () => space.clock.now;
  const shown = (bot = "helper", judge = SEES) => asksForPeople(store, bot, judge, { now: now() });
  const topics = (...args) => shown(...args).flatMap((each) => each.asks.map((ask) => ask.topic)).sort();
  const leave = (ask) => serveAsksLeave(store, { helper: "helper", asks: [ask], seen: now(), why: "Yours" }, SEES, { now: now() });
  const check = async (options = {}, hold = {}) => {
    const client = { botsState: async () => null, botsCheck: async (fields) => await serveBotCheck(store, fields, () => true, { now, judge: SEES, ...options }) };
    const session = { env: {}, treeFacts: noCard, objectBots: objectFirstBots({ client, home: "object", scope: "private", names: new Set(), workspaceId: "ws_fake", userId: "acct-ada" }) };
    return (await botCheckAnswer(session, "helper", null, now(), async () => [{ bot: "helper", name: "Helper" }], hold)).content[0].text;
  };
  return { space, store, body, shown, topics, leave, check, props, owed, file };
}

test("an ask on the person is in their assistant's inbox, and leaves the inbox when it is left for them", async () => {
  const w = await office();
  assert.deepEqual(w.topics(), ["Stall colours", "Tent"]);
  const [ada] = w.shown();
  assert.equal(ada.person, "@ada");
  const tent = ada.asks.find((ask) => ask.topic === "Tent");
  assert.equal(w.leave(tent.ask).results[0].outcome, "left");
  assert.deepEqual(w.topics(), ["Stall colours"]);
  await w.space.put(NOTE, w.body([line(at(9), "planner", "role:pos-1", "It is windy.", { re: at(2) })]));
  assert.deepEqual(w.topics(), ["Stall colours", "Tent"], "a new message brings it back");
});

test("their own list says it isn't looked at yet, and nothing of the sort to somebody whose card names no assistant", async () => {
  const w = await office();
  const listed = () => serveMailRowAsk(w.store, { ask: "asks", userId: "acct-ada", handles: ["@ada"] }, SEES, { now: w.space.clock.now }).you;
  const looks = () => Object.fromEntries(listed().map((each) => [each.topic, each.looked]));
  assert.deepEqual(looks(), { "Stall colours": null, Tent: null });
  w.leave(listed().find((each) => each.topic === "Tent").ask);
  assert.equal(looks().Tent.why, "Yours");
  w.props["areas/people/ada.md"] = { kind: "person", delegate: "planner" };
  assert.equal(looks()["Stall colours"], undefined, "the assistant asked it, so it has nothing to look at");
  w.props["areas/people/ada.md"] = { kind: "person" };
  assert.equal(looks()["Stall colours"], undefined, "no assistant, so nobody is late to look");
  assert.equal(looks().Tent.why, "Yours", "what was said stands");
});

test("the page lists what was left for them first, across its pages; an agent's list keeps its own order", async () => {
  const w = await office({ asks: Array.from({ length: 60 }, (_, n) => [n % 59, `Ask ${n}`]) });
  const read = (page, next) => {
    const fields = { ask: "asks", userId: "acct-ada", handles: ["@ada"], ...(next ? { next } : {}) };
    return page ? serveMailRows(w.store, MAIL_ROW_OPS.ASK, fields, SEES) : serveMailRowAsk(w.store, fields, SEES);
  };
  const all = (page) => {
    const found = [];
    for (let next; ; ) {
      const answer = read(page, next);
      found.push(...answer.you);
      if (answer.next === null) return found;
      next = answer.next;
    }
  };
  const before = all(true).map((each) => each.ask);
  assert.equal(new Set(before).size, 60);
  assert.ok(read(true).you.length < 60, "more than one page");
  const last = before.at(-1);
  w.leave(last);
  assert.deepEqual(all(true).map((each) => each.ask), [last, ...before.slice(0, -1)]);
  assert.deepEqual(all(false).map((each) => each.ask), before);
  // A place in the list from before `left` was in it still reads on.
  const { left: _, ...old } = JSON.parse(read(true).next);
  assert.equal(read(true, JSON.stringify(old)).error, undefined);
});

test("reopening it brings it back", async () => {
  const w = await office();
  const tent = w.shown()[0].asks.find((ask) => ask.topic === "Tent");
  w.leave(tent.ask);
  if (!w.space.all("SELECT name FROM pragma_table_info('ws_obligations')").some((column) => column.name === "reopened_at")) w.space.sql.exec("ALTER TABLE ws_obligations ADD COLUMN reopened_at INTEGER");
  w.space.sql.exec("UPDATE ws_obligations SET reopened_at = ? WHERE rowid = ?", w.space.clock.now, Number(tent.ask.slice(3)));
  assert.deepEqual(w.topics(), ["Stall colours", "Tent"]);
});

test("attack: only the bot their card names, and only one that is theirs", async () => {
  const w = await office();
  assert.deepEqual(w.shown("planner"), []);
  assert.deepEqual(w.shown("stranger"), []);
  // Kim's card names Ada's bot: that is not Kim's to give, so nobody is `helper`'s but Ada.
  assert.deepEqual(w.shown().map((each) => each.person), ["@ada"]);
  w.props["areas/people/ada.md"].delegate = "stranger";
  assert.deepEqual([...w.shown("helper"), ...w.shown("stranger")], []);
});

test("attack: an ask in a note it can't open, and its own ask to them, are not here", async () => {
  const w = await office({ asks: [[1, "Tent"], [2, "Mine", "helper"]] });
  assert.deepEqual(w.topics(), ["Tent"], "its own ask to them is not here");
  assert.deepEqual(w.shown("helper", { sees: () => false }), []);
});

test("an ask the assistant's own queue is routed is on its check once, under the person, until it is left or closed", async () => {
  const w = await office({ power: true });
  const queue = () => w.store.areaRoutines.inbox;
  assert.deepEqual(w.space.all("SELECT DISTINCT handled_by FROM ws_obligations").map((row) => row.handled_by), ["helper"], "routed to it");
  assert.equal(queue().check("helper").length, 2, "and in its queue");
  assert.deepEqual(w.topics(), ["Stall colours", "Tent"]);
  const said = await w.check();
  assert.match(said, /^Nothing new of your own\./);
  assert.match(said, /Asks on @ada, not on you \(2\)/);
  assert.ok(!said.includes("mail for position"), "never twice");
  assert.ok(!said.includes("acct-ada"), "no account id is said");
  const work = JSON.parse(await w.check({}, { work: true }));
  assert.deepEqual(work.tasks.map((task) => task.kind), ["for_person", "for_person"]);

  // Leaving one takes it out of the queue too, so a held check isn't answered by it and nothing counts it as waiting.
  const tent = w.shown()[0].asks.find((ask) => ask.topic === "Tent");
  w.leave(tent.ask);
  assert.deepEqual(w.topics(), ["Stall colours"]);
  assert.deepEqual(queue().counts().map((each) => [each.bot, each.count]), [["helper", 1]]);
  const next = w.body([line(at(9), "planner", "role:pos-1", "It is windy.", { re: at(2) })]);
  await w.space.put(NOTE, next);
  w.file(next);
  assert.deepEqual(w.topics(), ["Stall colours", "Tent"], "a new message brings it back");
  assert.ok(!(await w.check()).includes("mail for position"));
});

test("an ask routed to the assistant for somebody it isn't the assistant of stays in its own queue", async () => {
  const w = await office({ power: true });
  w.props["areas/people/ada.md"].delegate = "stranger";
  const said = await w.check();
  assert.match(said, /^2 new for helper:/);
  assert.equal(said.split("mail for position pos-1").length - 1, 2);
  assert.ok(!said.includes("acct-ada"));
});

test("nothing is added to the assistant's queue, and its check says whose they are and how to end one", async () => {
  const w = await office();
  await w.check();
  const said = await w.check();
  assert.match(said, /^Nothing new of your own\./);
  assert.match(said, /Asks on @ada, not on you \(2\)/);
  assert.match(said, /- ob-\d+ "Tent" from planner, .*: inbox\/mail\/direct\/pos-1--pos-2\.md \(thread t_/);
  assert.match(said, /op: "leave"/);
  assert.ok(!said.includes("Which one?"), "never a message's words");
  assert.deepEqual(w.space.all("SELECT * FROM ws_bot_asks"), []);
  for (const { ask } of w.shown()[0].asks) w.leave(ask);
  const after = await w.check();
  assert.match(after, /^Nothing new\./);
  assert.ok(!after.includes("@ada"));
});

test("a held check is not ended by them, and a long list says how many more", async () => {
  const w = await office({ asks: Array.from({ length: MAX_FOR_PERSON + 5 }, (_, n) => [n, `Ask ${n}`]) });
  const [ada] = w.shown();
  assert.deepEqual([ada.asks.length, ada.more], [MAX_FOR_PERSON, 5]);
  await w.check();
  let waits = 0;
  await w.check({ wait: async () => void (waits += 1, (w.space.clock.now += 60_000)) }, { wait: 60 });
  assert.ok(waits > 0, "it waited for something of its own");
});

// SUPA-476: each of up to eight pages walked every open ask again, most of what a check-in read.
test("a list of several pages looks the open asks up once, and is the same list", async () => {
  const w = await office({ asks: Array.from({ length: 130 }, (_, n) => [n % 59, `Ask ${n}`]) });
  const now = w.space.clock.now;
  const fields = { ask: "asks", userId: "acct-ada", handles: ["@ada"] };
  const paged = [];
  for (let next; next !== null; ) {
    const answer = serveMailRowAsk(w.store, { ...fields, ...(next ? { next } : {}) }, SEES, { now });
    paged.push(...answer.you);
    next = answer.next;
  }
  assert.equal(paged.length, 130);
  let walks = 0;
  const { exec } = w.space.sql;
  w.space.sql.exec = (query, ...binds) => ((walks += /INDEXED BY ws_obligations_asks\b/.test(query) ? 1 : 0), exec(query, ...binds));
  const listed = asksOf(w.store, "helper", { account: "acct-ada", handle: "@ada" }, SEES, now);
  assert.deepEqual(listed.map((each) => each.ask), paged.map((each) => each.ask));
  assert.equal(walks, 1);
  // Kept for one list at one moment only: another moment, or the next list, looks again.
  const walk = {};
  serveMailRowAsk(w.store, fields, SEES, { now, walk });
  serveMailRowAsk(w.store, fields, SEES, { now: now + 1, walk });
  asksOf(w.store, "helper", { account: "acct-ada", handle: "@ada" }, SEES, now);
  assert.equal(walks, 4);
});

test("in a managed run's work list each is the person's, with how to end it, and its version holds between checks", async () => {
  const w = await office();
  const list = async () => JSON.parse(await w.check({}, { work: true }));
  const first = await list();
  const tasks = first.tasks.filter((task) => task.kind === "for_person");
  assert.deepEqual(tasks.map((task) => [task.person, task.disposition, task.topic]).sort(), [["@ada", "review", "Stall colours"], ["@ada", "review", "Tent"]]);
  assert.match(tasks[0].how, /on @ada, not you/);
  w.space.clock.now += 60_000;
  assert.equal((await list()).snapshot, first.snapshot, "the time of the check is no change");
});

test("a list that can't be read never fails the assistant's own check", async () => {
  const w = await office();
  await w.check();
  w.store.facts.jobs = () => {
    throw new Error("no");
  };
  assert.match(await w.check(), /^Nothing new\./);
});

/** Ada's own list as her Tex reads it. */
const listOf = (w, handle = "@ada") => serveAsksList(w.store, { userId: `acct-${handle.slice(1)}`, handles: [handle], grantId: "g" }, SEES, { now: w.space.clock.now });

test("Tex on their card is their assistant: no bot is shown their asks, and each says Tex hasn't looked yet", async () => {
  const w = await office();
  assert.equal(listOf(w).assistant, "helper");
  w.props["areas/people/ada.md"].delegate = "Tex";
  assert.deepEqual(w.shown(), [], "the bot before it is shown them no more");
  const { assistant, you } = listOf(w);
  assert.equal(assistant, "Tex");
  assert.deepEqual(you.map((each) => each.looked), [null, null], "not looked at yet, said of Tex as of a bot");
  assert.equal(listOf(w, "@kim").assistant, null, "and nobody else's");
  const [first] = you;
  const left = serveAsksLeave(w.store, { userId: "acct-ada", handles: ["@ada"], asks: [first.ask], seen: w.space.clock.now, why: "You pick", app: "Tex" }, SEES, { now: w.space.clock.now });
  assert.equal(left.results[0].outcome, "left");
  assert.equal(listOf(w).you.find((each) => each.ask === first.ask).looked.name, "Tex");
});

test("a person who never signed a comment here has an assistant too: they are known by the handle they came with", async () => {
  const w = await office();
  w.space.sql.exec("DELETE FROM ws_comment_people");
  assert.equal(listOf(w).assistant, "helper");
  assert.deepEqual(listOf(w).you.map((each) => each.looked), [null, null]);
  w.props["areas/people/ada.md"].delegate = "Tex";
  assert.equal(listOf(w).assistant, "Tex");
});

test("Tex in the position under theirs is their assistant whatever bot the card still names, until somebody else holds it", async () => {
  const w = await office();
  const seated = (actor, parent = "pos-1") => seedSeats(w.space.sql, [seat("pos-1", "human", "acct-ada", null), seat("pos-2", "bot", "planner", "pos-1"), seat("pos-3", "bot", actor, parent)]);
  seated("tex");
  assert.equal(listOf(w).assistant, "Tex");
  assert.deepEqual(w.shown(), []);
  // What is asked of the position is the person's: a bot that never checks in would have kept it for good.
  const asked = w.body([line(at(8), "planner", "role:pos-3", "[topic: Chairs] How many?", { kind: "ask" })]);
  await w.space.put(NOTE, asked);
  w.file(asked);
  assert.deepEqual(listOf(w).you.map((each) => each.topic).sort(), ["Chairs", "Stall colours", "Tent"]);
  assert.ok(!JSON.stringify(listOf(w)).includes('"acct-ada","name"'));
  seated("tex", "pos-2");
  assert.equal(listOf(w).assistant, "helper", "a position further down is not their assistant's");
  seated("helper");
  assert.equal(listOf(w).assistant, "helper");
  assert.deepEqual(w.topics(), ["Stall colours", "Tent"], "handed back, the bot has them again");
});

test("a human step remains in their inbox without dispatching their delegate twice", async () => {
  const w = await office();
  const { keepOwnSteps, keepRequests } = await import("../src/projects/objectRules.js");
  const noteId = "0199a000-0000-7000-8000-000000000002";
  const path = "projects/fair/lifecycle.csv";
  await w.space.make(noteId, path, "id,step\nv,Venue");
  const at = w.space.clock.now;
  const step = { id: "v", step: "Venue", type: "decision", assignee: "@ada", instructions: "Which venue should we use?" };
  keepOwnSteps(appDb(w.store.sql), { noteId, steps: [{ step, person: "@ada", role: "owner" }], at });
  keepRequests(appDb(w.store.sql), noteId, [{ thread: "lifecycle:v", person: "@ada", topic: "Venue", expects: "decision" }]);
  const human = () => serveMailRowAsk(w.store, { ask: "asks", userId: "acct-ada", handles: ["@ada"] }, SEES, { now: at }).you.find(q => q.note === path);
  assert.equal(human().interaction.expects, "decision");
  assert.equal(w.shown()[0].asks.length, 3);
  const thread = "lifecycle:v";
  w.store.areaRoutines.inbox.add({ bot: "helper", noteId, note: path, kind: "doc", from: "planner", at, ask: true, addressed: "one", thread, threadKey: thread });
  assert.deepEqual(w.topics(), ["Stall colours", "Tent"]);
  assert.equal(human().interaction.key, thread);
  keepOwnSteps(appDb(w.store.sql), { noteId, steps: [], at: at + 1 });
  assert.equal(human(), undefined);
});
