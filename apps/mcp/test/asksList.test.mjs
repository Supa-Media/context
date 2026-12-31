// Someone's asks with the facts an agent sorts them by (`src/workspaceStore/asks/list.js`, SUPA-292), over rows the
// writer made from notes. Made-up mail only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `if (!own)` made never true in `serveAsksList` → "naming someone shows only what the caller can open" fails.
//  2. `sees` always true in `projectsFor` → "a project the caller may not open" fails.
//  3. `saidAt` dropped from `fresh` in `withLooks` → "an ask reads as not looked at" fails.
//  4. `judge.sees`, the bot's own ask or the review check dropped from `looks.js` → "a bot can't mark its own ask" fails.
//  5. The `seen` check dropped from `outcomeOf` → "an ask reads as not looked at" fails.
//  6. Any `from` taken in `serveAsksLeave` → "a connection that is several bots says which" fails.
//  7. `kind <> 'ack'` dropped from `askNow` → "an acknowledgement in the thread" fails; `lastAt` left out of `outcomeOf` → the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import { seedSeats } from "./orgSeats.mjs";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import { serveAsksList } from "../src/workspaceStore/asks/list.js";
import { serveAsksLeave, withLooks } from "../src/workspaceStore/asks/looks.js";
import { docAskKey } from "../src/workspaceStore/docAskLines.js";
import { projectPlaces, projectsNamed } from "../src/projects/object/projectsNamed.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { mailReader } from "../src/workspaceStore/mailRows/reader.js";
import { serveMailRowAsk } from "../src/workspaceStore/mailRows/reads.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { obligations } from "../src/workspaceStore/obligations.js";

const ADA = { userId: "acct-ada", handles: ["@ada"], grantId: "g-ada" };
const LEE = { userId: "acct-lee", handles: ["@lee"], grantId: "g-lee" };
const seat = (id, kind, actor, parent, title) => ({ id, kind, actor, parent, title, areas: [], path: `organization/positions/${id}.md` });
const SEATS = [seat("pos-1", "human", "acct-ada", null, "Lead"), seat("pos-2", "bot", "planner", "pos-1", "Plans"), seat("pos-3", "human", "acct-lee", "pos-1", "Sales"), seat("pos-4", "bot", null, "pos-1", "Empty")];
const card = (slug) => ({ path: `bots/ada/${slug}/about.md`, folder: `bots/ada/${slug}`, slug, ownerFolder: "ada", props: { bot: slug, holder: slug } });
const CARDS = ["planner", "scribe"].map(card);
const idOf = (n) => `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const MAIL = "inbox/mail/direct/pos-1--pos-2.md";
const HIDDEN = "projects/secret/about.md";
const project = (id, status, title) => `---\nid: ${id}\nstatus: ${status}\ntitle: ${title}\n---\n# ${title}\n`;

async function office() {
  const space = workspace();
  seedSeats(space.sql, SEATS);
  const notes = {
    [MAIL]: note([
      line(at(1), "planner", "role:pos-1", "[topic: Stall colours for FAIR-1] Red or blue?", { kind: "ask" }),
      line(at(2), "planner", "role:pos-1", "[topic: Tent] See projects/tent/ first, and FAIR-9.", { kind: "ask" }),
      line(at(9), "planner", "role:pos-1", "Still waiting.", { re: at(2), kind: "ask" }),
    ]),
    "projects/fair/about.md": project("FAIR-1", "finished Dec 8", "Fair"),
    "projects/tent/about.md": project("FAIR-2", "in progress", "Tent"),
    [HIDDEN]: project("FAIR-9", "finished", "Zebra"),
  };
  let n = 0;
  for (const [path, text] of Object.entries(notes)) await space.make(idOf((n += 1)), path, text);
  const facts = workspaceFacts(space.sql, space.objects);
  facts.projectIdNext({ label: "fair" });
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, facts, mailBots: mailBots(space.sql), areaRoutines: { bots: { cards: () => CARDS } }, apps: { named: projectsNamed, places: projectPlaces(facts) } };
  const owed = obligations(space.sql);
  for (const { id, at: opened } of space.threads(idOf(1)).map((row) => ({ id: row.id.split(":")[1], at: row.since ?? row.last_at }))) owed.open({ source: "mail", noteId: idOf(1), thread: id, position: "pos-1", owedBy: "acct-ada", at: opened });
  const judge = { sees: ({ path }) => path !== HIDDEN };
  const list = (who, args = {}, by = judge) => serveAsksList(store, { ...who, ...args }, by, { now: space.clock.now });
  const page = (who, by = judge) => serveMailRowAsk(store, { ...who, ask: "asks" }, by, { now: space.clock.now });
  const leave = (who, asks, over = {}, by = judge) => serveAsksLeave(store, { ...who, asks, seen: space.clock.now, ...over }, by, { now: space.clock.now });
  return { space, store, list, page, leave, notes };
}
const lookedAt = (answer, topic) => answer.you.find((ask) => ask.topic === topic).looked;
const idFor = (answer, topic) => answer.you.find((ask) => ask.topic === topic).ask;
const topics = (answer) => answer.you.map((ask) => ask.topic).sort();

test("it is the page's own list, each ask with its facts", async () => {
  const w = await office();
  const [mine, page] = [w.list(ADA), w.page(ADA)];
  assert.deepEqual(mine.you.map(({ facts: _facts, ...ask }) => ask), page.you);
  assert.deepEqual(mine.counts, page.counts);
  assert.equal(page.you.length, 2);
  const tent = mine.you.find((ask) => ask.topic === "Tent");
  assert.equal(tent.facts.messages, 2);
  assert.equal(tent.facts.last_at, Date.parse(at(9)));
  assert.equal(tent.facts.last_text, "Still waiting.");
  assert.equal(mine.you.find((ask) => ask !== tent).facts.last_text, null, "an ask nobody wrote under says its words once");
  assert.equal(tent.facts.asked, "See projects/tent/ first, and FAIR-9.", "the ask's own words, not the newest line's");
  assert.equal(tent.facts.asker_waiting, true);
  assert.equal(tent.facts.asker_gone, false);
  assert.equal(tent.facts.age_days, 0);
});

test("an ask still says its words with more than ten newer messages under it", async () => {
  const w = await office();
  const later = Array.from({ length: 12 }, (_, n) => line(at(10 + n), "planner", "role:pos-1", `Nudge ${n}.`, { re: at(2) })).join("\n");
  await w.space.put(idOf(1), w.notes[MAIL].replace("Still waiting.\n", `Still waiting.\n${later}\n`));
  const tent = w.list(ADA).you.find((ask) => ask.topic === "Tent");
  assert.ok(tent.facts.messages > 10, "the ask is past the newest ten");
  assert.equal(tent.facts.last_text, "Nudge 11.");
  assert.equal(tent.facts.asked, "See projects/tent/ first, and FAIR-9.");
});

test("the projects an ask names say whether they are finished, by id and by folder", async () => {
  const mine = (await office()).list(ADA);
  const work = (topic) => mine.you.find((ask) => ask.topic.startsWith(topic)).facts.work.map(({ id, finished }) => [id, finished]);
  assert.deepEqual(work("Stall"), [["FAIR-1", true]]);
  assert.deepEqual(work("Tent"), [["FAIR-2", false]]);
  assert.equal(mine.notes["projects/fair/about.md"], "projects/fair/about.md", "the gateway judges it again");
});

test("attack: a project the caller may not open is not named by an ask that mentions it", async () => {
  const w = await office();
  const said = JSON.stringify(w.list(ADA));
  assert.ok(!said.includes("Zebra") && !said.includes(HIDDEN));
  assert.ok(JSON.stringify(w.list(ADA, {}, { sees: () => true })).includes("Zebra"), "and it is, to one who may");
});

test("somebody else's list, by handle, position or bot; never by a name nobody has", async () => {
  const w = await office();
  // A bot on the person's own account asks for the person.
  w.store.mailBots.bind("g-ada", { bot: "scribe", name: "Scribe" });
  assert.deepEqual(w.list(ADA).you, [], "its own list is the bot's");
  assert.deepEqual(topics(w.list(ADA, { for: "@Ada" })), ["Stall colours for FAIR-1", "Tent"]);
  assert.deepEqual(topics(w.list(LEE, { for: "pos-1" })), ["Stall colours for FAIR-1", "Tent"]);
  assert.equal(w.list(LEE, { for: "planner" }).ok, true);
  for (const who of ["@nobody", "pos-4", "pos-99", "stranger", " "]) assert.deepEqual(w.list(LEE, { for: who }), { served: true, ok: false, error: "nobody" }, who);
});

test("attack: naming someone shows only what the caller can open, and nothing of their reviews", async () => {
  const w = await office();
  assert.deepEqual(w.list(LEE, { for: "pos-1" }, { sees: () => false }).you, []);
  obligations(w.space.sql).open({ source: "review", noteId: `rv-${"a".repeat(64)}`, thread: "r1", position: "pos-1", owedBy: "pos-1", at: Date.parse(at(3)) });
  assert.equal(w.page(ADA).counts.you, 3, "the made-up review is one the ledger lists");
  assert.equal(w.list(ADA).you.length, 3);
  const theirs = w.list(LEE, { for: "pos-1" });
  assert.equal(theirs.you.length, 2);
  assert.equal("counts" in theirs, false, "a count would say one was left out");
});

test("rows off: not served", () => {
  assert.deepEqual(serveAsksList({ sql: {}, mailRows: null }, ADA, {}), { served: false });
});

const SCRIBE = { userId: "acct-ada", handles: ["@ada"], grantId: "g-scribe" };

test("an ask reads as not looked at until the assistant leaves it, and again once something new is said", async () => {
  const w = await office();
  w.store.mailBots.bind("g-scribe", { bot: "scribe", name: "Scribe" });
  const first = w.list(SCRIBE, { for: "pos-1" });
  assert.equal(lookedAt(first, "Tent"), null, "listing it is not looking at it");
  const tent = idFor(first, "Tent");
  assert.deepEqual(w.leave(SCRIBE, [tent], { seen: first.at, why: "  Needs your\n budget call " }).results, [{ ask: tent, outcome: "left" }]);
  const after = w.list(ADA);
  assert.deepEqual(lookedAt(after, "Tent"), { by: "scribe", name: "scribe", at: w.space.clock.now, why: "Needs your budget call" });
  assert.equal(lookedAt(after, "Stall colours for FAIR-1"), null);
  await w.space.put(idOf(1), w.notes[MAIL].replace("Still waiting.\n", `Still waiting.\n${line(at(12), "planner", "role:pos-1", "It rained.", { re: at(2) })}\n`));
  assert.equal(w.list(ADA).you.find((ask) => ask.topic === "Tent").facts.messages, 3, "the line landed");
  assert.equal(lookedAt(w.list(ADA), "Tent"), null);
  // What came after the list was read is never called looked at.
  assert.equal(w.leave(SCRIBE, [tent], { seen: Date.parse(at(11)) }).results[0].outcome, "newer");
  assert.equal(lookedAt(w.list(ADA), "Tent"), null);
  assert.equal(w.leave(SCRIBE, [tent], { seen: Date.parse(at(12)) }).results[0].outcome, "left");
});

test("an acknowledgement in the thread, such as the assistant's own that it passed the ask on, leaves the look standing", async () => {
  const w = await office();
  w.store.mailBots.bind("g-scribe", { bot: "scribe", name: "Scribe" });
  const tent = idFor(w.list(ADA), "Tent");
  const say = (...lines) => w.space.put(idOf(1), w.notes[MAIL].replace("Still waiting.\n", `Still waiting.\n${lines.map((each) => `${each}\n`).join("")}`));
  w.leave(SCRIBE, [tent], { why: "Yours to decide" });
  const ack = line(at(12), "scribe", "planner", "Passed on.", { re: at(2), kind: "ack" });
  await say(ack);
  assert.equal(w.space.threads(idOf(1)).at(-1).last_at, Date.parse(at(12)), "the line landed");
  assert.equal(lookedAt(w.list(ADA), "Tent")?.why, "Yours to decide");
  assert.equal(w.leave(SCRIBE, [tent], { seen: Date.parse(at(11)) }).results[0].outcome, "newer", "yet a list read before it is still behind");
  await say(ack, line(at(13), "planner", "role:pos-1", "It rained.", { re: at(2) }));
  assert.equal(lookedAt(w.list(ADA), "Tent"), null, "a line that says something does end it");
});

test("a person's own app names itself, and a connection that is several bots says which", async () => {
  const w = await office();
  const tent = idFor(w.list(ADA), "Tent");
  w.leave(ADA, [tent], { app: "Tex" });
  assert.deepEqual([lookedAt(w.list(ADA), "Tent").by, lookedAt(w.list(ADA), "Tent").name], ["@ada", "Tex"]);
  for (const bot of ["scribe", "clerk"]) w.store.mailBots.bind("g-scribe", { bot, name: bot });
  assert.equal(w.leave(SCRIBE, [tent]).error, "from");
  assert.equal(w.leave(SCRIBE, [tent], { from: "@ada" }).error, "from", "nor as somebody it is not");
  assert.equal(w.leave(SCRIBE, [tent], { from: "clerk", app: "Tex" }).results[0].outcome, "left");
  assert.equal(lookedAt(w.list(ADA), "Tent").name, "clerk", "a bot is never named by its app");
});

test("attack: a bot can't mark its own ask, and a hidden, missing, settled or review ask answer alike", async () => {
  const w = await office();
  const tent = idFor(w.list(ADA), "Tent");
  w.store.mailBots.bind("g-planner", { bot: "planner", name: "Planner" });
  assert.equal(w.leave({ ...SCRIBE, grantId: "g-planner" }, [tent]).results[0].outcome, "own");
  assert.equal(w.leave(LEE, [tent], {}, { sees: () => false }).results[0].outcome, "not_found");
  obligations(w.space.sql).open({ source: "review", noteId: `rv-${"a".repeat(64)}`, thread: "r1", position: "pos-1", owedBy: "pos-1", at: Date.parse(at(3)) });
  const review = w.list(ADA).you.find((ask) => ask.source === "review");
  assert.equal(review.interaction.expects, "approval");
  assert.equal("looked" in review, false);
  obligations(w.space.sql).open({ source: "review", noteId: idOf(1), thread: "r2", position: "pos-1", owedBy: "pos-1", at: Date.parse(at(3)) });
  const onNote = `ob-${w.space.all("SELECT rowid AS ref FROM ws_obligations WHERE thread = 'r2'")[0].ref}`;
  for (const ask of [review.ask, onNote, "ob-999", "wait-nothing", "nonsense"]) assert.equal(w.leave(LEE, [ask]).results[0].outcome, "not_found", ask);
  assert.equal(lookedAt(w.list(ADA), "Tent"), null, "and nothing was kept");
  for (const bad of [{ asks: [] }, { seen: "now" }, { seen: undefined }]) assert.equal(w.leave(ADA, [tent], bad).error, "invalid");
  assert.equal(w.leave(ADA, [tent], { why: "x".repeat(201) }).error, "why");
});

test("a waiting thread with no obligation, and a comment, are left and come back the same way", async () => {
  const w = await office();
  const id = w.space.threads(idOf(1)).find((row) => row.topic === "Tent").id;
  assert.equal(w.leave(ADA, [`wait-${id}`]).results[0].outcome, "left");
  // Whoever asked last in a thread somebody else opened is the one who can't mark it.
  await w.space.put(idOf(1), w.notes[MAIL].replace("Still waiting.\n", `Still waiting.\n${line(at(12), "scribe", "role:pos-1", "And the poles?", { re: at(2), kind: "ask" })}\n`));
  w.store.mailBots.bind("g-scribe", { bot: "scribe", name: "Scribe" });
  assert.equal(w.leave(SCRIBE, [`wait-${id}`]).results[0].outcome, "own");
  w.store.mailBots.bind("g-planner", { bot: "planner", name: "Planner" });
  assert.equal(w.leave({ ...SCRIBE, grantId: "g-planner" }, [`wait-${id}`]).results[0].outcome, "left");
  assert.equal(w.leave(ADA, [`wait-${id}`]).results[0].outcome, "left");
  const reader = mailReader(w.store, ADA, { sees: () => true });
  const looked = (ask) => withLooks(w.store, reader, [{ ask, source: "mail" }], { now: w.space.clock.now })[0].looked;
  assert.equal(looked(`wait-${id}`).by, "@ada");
  // A comment ask's thread is in its page: a reply there is something new, and a comment in another thread is not.
  const PAGE = idOf(9);
  const page = (more = "", other = "") => `# Page\n\nWords.\n\n\`\`\`comments\nk7f2 "Words"\n- ${at(3)} Lee: @scribe is this right?\n${more}zz11 "Page"\n- ${at(3)} Lee: Nice.\n${other}\`\`\`\n`;
  await w.space.make(PAGE, "areas/plans.md", page());
  const ref = obligations(w.space.sql).open({ source: "comment", noteId: PAGE, thread: docAskKey("scribe", `k7f2|Lee|${at(3)}`, true), position: null, owedBy: "scribe", at: Date.parse(at(3)) });
  assert.ok(ref);
  const ask = `ob-${w.space.all("SELECT rowid AS ref FROM ws_obligations WHERE note_id = ?", PAGE)[0].ref}`;
  assert.equal(w.leave(ADA, [ask]).results[0].outcome, "left");
  await w.space.put(PAGE, page("", `- ${at(8)} Lee: Very.\n`));
  assert.equal(looked(ask).by, "@ada");
  await w.space.put(PAGE, page(`- ${at(9)} Lee: Hello?\n`));
  assert.equal(looked(ask), null);
});
