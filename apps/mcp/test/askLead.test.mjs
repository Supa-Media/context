// A stuck bot's question, answered by its lead or a stand-in (`src/tools/notes/askLead.js`,
// `src/projects/decisionSheet.js`; docs/decisions/app-and-console/ask-lead.md).
//
// Sabotage: each of these, tried, fails the test named after it.
//  1. The `RESERVED` branch of `ask` skipped → "a stand-in is never started for".
//  2. `awake` answering false → "an awake lead is mailed".
//  3. The ticket's hash not compared in `openQuestion` → "a ticket works once".
//  4. `decisionRowsProblem` not called in `write.js` → "an ordinary save can't".
//  5. `holdsSeat` answering the caller → "only the lead answers without a ticket".
//  6. `placeOf` always `shared` → "a private project's question".
import assert from "node:assert/strict";
import { test } from "node:test";

import comments from "../../../packages/shared/src/comments.cjs";
import mail from "../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { DECISIONS, decisionRowsProblem, HEADER, readRun, sameQuestion, writeRun } from "../src/projects/decisionSheet.js";
import { parseSheet, serializeSheet } from "../src/sheets/csv.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { callTool } from "../src/tools/dispatch.js";
import { readAskLead, toolAskLead } from "../src/tools/notes/askLead.js";
import { toolWriteSheetRows } from "../src/tools/notes/sheetRows.js";
import { translateV2Params } from "../src/tools/v2/translate.js";
import { withServedTree } from "./servedTree.mjs";

const FOLDERS = ["projects", "organization", "inbox"].map((prefix) => ({ prefix, visibility: "team" }));
const RULES = FOLDERS.map(({ prefix, visibility }) => ({ prefix, vis: visibility }));
const SEATS = [
  { id: "pos-1", kind: "human", actor: "user-1", path: "organization/positions/company-lead/about.md", parent: null, title: "Company lead" },
  { id: "pos-3", kind: "bot", actor: "rook", path: "organization/positions/cto/about.md", parent: "pos-1", title: "CTO" },
  { id: "pos-25", kind: "bot", actor: "wren", path: "organization/positions/closer/about.md", parent: "pos-3", title: "Release Engineer" },
];
const WREN = { bot: "wren", botName: "Wren", name: "Fern", mail: "fern-via-wren-1a2b" };
const ROOK = { bot: "rook", botName: "Rook", name: "Ash", mail: "ash-via-rook-1a2b" };
const QUESTION = "Ship the two fixes together?";
const MAIL_PATH = "projects/gate/mail.md";

/** `presence` and `sees` are what the workspace object says of the CTO's bot (`workspaceStore/mailReaders.js` `readerOf`). */
function world({ presence = "paused", sees = true, seats = SEATS } = {}) {
  const objects = new Map();
  const failing = new Map();
  const pinned = [];
  let etag = 0;
  const base = {
    actor: { workspaceId: "ws_one", workspaceSlug: "supa", name: "@nora", role: "editor", helper: WREN },
    env: {},
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, arrayBuffer: async () => new TextEncoder().encode(object.text).buffer } : null;
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if ((failing.get(key) ?? 0) > 0) {
        failing.set(key, failing.get(key) - 1);
        return null;
      }
      if (options.onlyIf?.absent && current) return null;
      if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
      const next = { etag: `e${(etag += 1)}`, text: typeof value === "string" ? value : new TextDecoder().decode(value) };
      objects.set(key, next);
      return { etag: next.etag };
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, size: objects.get(key).text.length, uploaded: new Date(0), etag: objects.get(key).etag })), truncated: false };
    },
  };
  const store = withPrivacyAuthority(withServedTree(base), { rules: { etag: "rows-v1", accessVersion: 1, folders: FOLDERS, notes: [] }, setAccess: async (...asked) => (pinned.push(JSON.stringify(asked)), { ok: true, version: 2 }) });
  const state = { presence, sees, seats };
  const chart = () => (state.seats === null ? { ok: false } : { ok: true, decision: { version: 1, record: { mailSeats: state.seats, links: [] } } });
  Object.defineProperty(store, "objectReading", { configurable: true, value: { client: { readDecision: async () => chart() }, home: "object", scope: "team", names: [], workspaceId: "ws_one", userId: "user-1" } });
  store.objectMail = {
    readers: async (path, names) => (state.presence === null ? null : names.map((name) => ({ name, kind: "bot", sees: state.sees, lastCheck: null, runtime: "tex", presence: state.presence, checksEvery: 60 }))),
  };
  const put = (key, text) => objects.set(key, { etag: `e${(etag += 1)}`, text });
  put("projects/gate/about.md", "---\ntitle: Gate\nstatus: in progress\n---\n# Gate\n");
  put("projects/other/about.md", "---\ntitle: Other\nstatus: in progress\n---\n# Other\n");
  for (const seat of SEATS) put(seat.path, `---\ntitle: ${seat.title}\n---\n`);
  for (const bot of ["wren", "rook"]) put(`bots/nora/${bot}/about.md`, `---\nkind: agent\nholder: ${bot}\nmail_name: ${bot}\nbelongs_to: "@nora"\n---\n`);
  const overrides = new PrivacyOverrides();
  const access = [store, "team", RULES, overrides];
  let clock = Date.parse("2026-12-28T15:00:00.000Z");
  const now = () => new Date((clock += 1000)).toISOString();
  const w = {
    objects, failing, pinned, access, state, put, store,
    pin: (path, tier) => overrides.set(path, tier),
    wait: (minutes) => (clock += minutes * 60_000),
    as: (helper) => (store.actor = { ...store.actor, helper }),
    call: async (args) => {
      const result = await toolAskLead(...access, { ask_lead: { project: "gate", ...args } }, {}, now);
      return { text: result.content.map((part) => part.text).join("\n"), isError: result.isError === true };
    },
    ask: (more = {}) => w.call({ op: "ask", question: QUESTION, kind: "choice", ...more }),
    rows: (path = DECISIONS) => (objects.has(path) ? parseSheet(objects.get(path).text).rows : []),
    asks: () => w.lines().filter((line) => line.mailKind === "ask"),
    threads: () => mailThreads.threadsOf(mail.parseMail(w.objects.get(MAIL_PATH)?.text ?? "").events).map((thread) => thread.state),
    lines: (path = MAIL_PATH) => mail.parseMail(objects.get(path)?.text ?? "").events.filter((event) => event.kind === "mail"),
  };
  return w;
}

const briefOf = (said) => {
  assert.equal(said.isError, false, said.text);
  const found = /You stand in for the .*"id":"(q-[0-9a-f]{8})","ticket":"([0-9a-f]+)"/.exec(said.text);
  assert.ok(found, `a stand-in's brief: ${said.text}`);
  return { id: found[1], ticket: found[2] };
};
const ANSWER = { op: "answer", answer: "No, one at a time.", rule: "Fixes to saving notes ship one at a time.", reason: "Easier to undo." };

test("a paused lead: a stand-in answers, the answer is a rule, and the bot that asked has it as mail", async () => {
  const w = world();
  const brief = briefOf(await w.ask());
  assert.ok(!w.objects.get(DECISIONS).text.includes(brief.ticket), "the ticket itself is not in the sheet");
  const opened = await w.call({ op: "open", ...brief });
  assert.match(opened.text, /stand-in for the CTO/);
  assert.match(opened.text, /Wren asks, in its own words: Ship the two fixes together\?/);
  assert.match(opened.text, /"context":"@supa"/);
  const said = await w.call({ ...ANSWER, ...brief });
  assert.match(said.text, /^recorded: q-/);
  const [row] = w.rows();
  assert.deepEqual([row.project, row.bot, row.kind, row.seat, row.state, row.answer, row.rule, row.decided_by, row.overturned], ["projects/gate", "Wren", "choice", "cto", "answered", ANSWER.answer, ANSWER.rule, "stand-in for CTO", ""]);
  const [line] = w.lines();
  assert.deepEqual([line.from, line.to], ["cto-subagent", "wren"]);
  assert.match(line.text, /No, one at a time\./);
  const [thread] = mailThreads.threadsOf(mail.parseMail(w.objects.get(MAIL_PATH).text).events);
  assert.deepEqual([thread.state, thread.waitingOn], ["closed", null]);
});

test("the same question again gets the answer on record, from any project, until a person overturns it", async () => {
  const w = world();
  await w.call({ ...ANSWER, ...briefOf(await w.ask()) });
  const again = await w.ask({ project: "other", question: "ship the two fixes   together" });
  assert.match(again.text, /^already answered by stand-in for CTO: No, one at a time\.\nRule: /);
  assert.equal(w.rows().length, 1);
  const set = await toolWriteSheetRows(...w.access, { path: DECISIONS, rows: { update: { match: { id: w.rows()[0].id }, set: { overturned: "Ship them together." } } } });
  assert.notEqual(set.isError, true, set.content[0].text);
  assert.match((await w.ask()).text, /^overturned: Ship them together\./);
});

test("an awake lead is mailed the question, and a stand-in answers only once it has been slow", async () => {
  const w = world({ presence: "on" });
  assert.match((await w.ask()).text, /^asked: CTO has your question/);
  assert.equal(w.rows()[0].state, "with lead");
  const [line] = w.asks();
  assert.deepEqual([line.from, line.to, line.mailKind], ["wren", "role:pos-3", "ask"]);
  assert.match(line.text, /Ship the two fixes together\?/);
  w.wait(29);
  assert.match((await w.ask()).text, /^waiting: CTO was asked/);
  assert.equal(w.asks().length, 1, "it is asked once");
  w.wait(2);
  const said = await w.ask();
  assert.match(said.text, /has not answered in 30 minutes/);
  await w.call({ ...ANSWER, ...briefOf(said) });
  assert.equal(w.rows().length, 1);
  assert.equal(w.rows()[0].decided_by, "stand-in for CTO");
  assert.deepEqual(w.threads(), ["closed", "closed"], "the lead owes nothing once a stand-in answered");
});

test("only the lead answers without a ticket, and its answer goes back in the thread it was asked in", async () => {
  const w = world({ presence: "on" });
  await w.ask();
  const { id } = w.rows()[0];
  assert.match((await w.call({ ...ANSWER, id })).text, /only the bot that holds CTO/);
  w.as(undefined);
  assert.match((await w.call({ ...ANSWER, id })).text, /only the bot that holds CTO/, "nor a person's own app");
  w.as(ROOK);
  const said = await w.call({ ...ANSWER, id });
  assert.match(said.text, /^recorded/, said.text);
  assert.equal(w.rows()[0].decided_by, "Rook (CTO)");
  const lines = w.lines();
  assert.equal(lines.length, 2);
  assert.deepEqual([lines[1].from, lines[1].to, lines[1].replyTo, lines[1].answer], ["rook", "wren", lines[0].at, "done"]);
  assert.match((await w.call({ ...ANSWER, id })).text, /^recorded/, "the same answer again changes nothing");
  assert.equal(w.lines().length, 2);
  assert.match((await w.call({ ...ANSWER, answer: "Yes", id })).text, /^already answered by Rook/);
});

test("a stand-in is never started for access, money or what can't be undone, whoever is away and however long", async () => {
  for (const kind of ["access", "money", "irreversible"]) {
    const w = world();
    assert.match((await w.ask({ kind })).text, /^asked: .*Only CTO can answer this/s);
    w.wait(600);
    for (const again of [kind, "choice"]) assert.match((await w.ask({ kind: again })).text, /^waiting: .*Only CTO can answer this/, "nor by calling it a choice later");
    assert.equal(w.asks().length, 1);
    assert.equal(readRun(w.rows()[0].run).ticket, null);
  }
});

test("a stand-in hands back what is not its to answer, and the next ask goes to the lead", async () => {
  const w = world();
  const brief = briefOf(await w.ask());
  assert.match((await w.call({ op: "answer", ...brief, refer: "access", reason: "It opens a private folder." })).text, /^handed back/);
  assert.deepEqual([w.rows()[0].kind, w.rows()[0].state, w.rows()[0].answer], ["access", "for the lead", ""]);
  assert.match(w.lines()[0].text, /for the real CTO, because it gives new access/);
  assert.match((await w.call({ ...ANSWER, ...brief })).text, /this question is over for you/);
  assert.match((await w.ask()).text, /^asked: CTO/);
});

test("a question found to be the lead's own while a stand-in has it ends the stand-in's ticket", async () => {
  const w = world({ presence: "on" });
  await w.ask();
  w.wait(31);
  const brief = briefOf(await w.ask());
  assert.match((await w.ask({ kind: "irreversible" })).text, /^waiting: .*can't be undone/);
  assert.match((await w.call({ ...ANSWER, ...brief })).text, /this question is over for you/);
  assert.equal(w.asks().length, 1);
});

test("a yes to a reserved question is for that project alone", async () => {
  const w = world({ presence: "on" });
  await w.ask({ kind: "irreversible" });
  w.as(ROOK);
  await w.call({ ...ANSWER, id: w.rows()[0].id });
  w.as(WREN);
  assert.match((await w.ask()).text, /was for that one time/);
  assert.match((await w.ask({ project: "other", kind: "irreversible" })).text, /^asked: CTO/);
});

test("a ticket works once, and a newer one replaces it", async () => {
  const w = world();
  const first = briefOf(await w.ask());
  const second = briefOf(await w.ask());
  assert.equal(first.id, second.id);
  for (const ticket of [first.ticket, "0".repeat(32)]) for (const args of [{ op: "open" }, ANSWER]) assert.match((await w.call({ ...args, id: first.id, ticket })).text, /over for you/);
  assert.match((await w.call({ ...ANSWER, ...second })).text, /^recorded/);
  assert.match((await w.call({ ...ANSWER, ...second, answer: "Yes" })).text, /^already answered/);
  assert.equal(w.rows()[0].answer, ANSWER.answer);
});

test("an answer that could not be saved reaches nobody, and one that could not be mailed is mailed when it is sent again", async () => {
  const w = world();
  const brief = briefOf(await w.ask());
  w.failing.set(DECISIONS, 50);
  assert.equal((await w.call({ ...ANSWER, ...brief })).isError, true);
  assert.equal(w.lines().length, 0);
  w.failing.set(DECISIONS, 0);
  w.failing.set(MAIL_PATH, 50);
  assert.match((await w.call({ ...ANSWER, ...brief })).text, /^recorded .*could not be told.*Send the same answer again/);
  w.failing.set(MAIL_PATH, 0);
  assert.match((await w.call({ ...ANSWER, ...brief, answer: "Yes" })).text, /^already answered/);
  for (let time = 0; time < 2; time += 1) assert.match((await w.call({ ...ANSWER, ...brief })).text, /^recorded/);
  assert.equal(w.lines().filter((line) => line.mailKind !== "close").length, 1);
});

test("a lead's mail that could not be sent is sent by the next call, once", async () => {
  const w = world({ presence: "on" });
  w.failing.set(MAIL_PATH, 50);
  assert.match((await w.ask()).text, /could not be asked.*make this same call again/s);
  w.failing.set(MAIL_PATH, 0);
  assert.match((await w.ask()).text, /^asked: CTO/);
  assert.equal(w.asks().length, 1);
  assert.equal(w.rows().length, 1);
});

/** The project, its sheet and its mail for its owners alone, as the private saves left them. */
async function privateWorld(options) {
  const w = world(options);
  w.pin("projects/gate/about.md", "private");
  assert.match((await w.ask()).text, /not found/, "somebody who can't open it can't ask in it");
  w.access[1] = "private";
  return w;
}
const OWN = "projects/gate/decisions.csv";

test("a private project's question stays in its folder", async () => {
  const w = await privateWorld({ sees: false });
  const brief = briefOf(await w.ask());
  assert.equal(w.objects.has(DECISIONS), false);
  assert.ok(w.pinned.some((asked) => asked.includes(OWN) && asked.includes("private")), `the sheet was made private: ${w.pinned}`);
  w.pin(OWN, "private");
  assert.match((await w.call({ ...ANSWER, ...brief })).text, /^recorded/);
  assert.ok(w.pinned.some((asked) => asked.includes(MAIL_PATH) && asked.includes("private")));
  w.pin(MAIL_PATH, "private");
  assert.match((await w.ask({ question: "Delete the old table?", kind: "irreversible" })).text, /CTO can't open projects\/gate.*no stand-in/);
  assert.equal(w.rows(OWN).length, 1);
});

test("a private project asks a lead who can open it, in its own mail alone", async () => {
  const w = await privateWorld({ presence: "on" });
  assert.match((await w.ask()).text, /^asked: CTO/);
  assert.deepEqual([...w.objects.keys()].filter((key) => !key.startsWith(".context/") && w.objects.get(key).text.includes("two fixes")).sort(), [OWN, MAIL_PATH]);
  assert.ok(w.pinned.some((asked) => asked.includes(MAIL_PATH) && asked.includes("private")));
});

test("a private project follows the organization's rules, and its sheet is never written while others can read it", async () => {
  const w = world();
  await w.call({ ...ANSWER, project: "other", ...briefOf(await w.ask({ project: "other" })) });
  w.pin("projects/gate/about.md", "private");
  w.access[1] = "private";
  assert.match((await w.ask()).text, /^already answered by stand-in for CTO.*\(q-\w+ in organization\/decisions.csv/s);
  w.put(OWN, HEADER);
  assert.match((await w.ask({ question: "Another?" })).text, /seen by more people than the project/);
  assert.equal(w.rows(OWN).length, 0);
});

test("a title is not written where people who can't open its position read it", async () => {
  const w = world({ presence: "on" });
  w.pin("organization/positions/cto/about.md", "private");
  w.pin(DECISIONS, "private");
  w.access[1] = "private";
  await w.ask({ kind: "money" });
  assert.equal(w.asks().length, 1);
  assert.doesNotMatch(w.objects.get(MAIL_PATH).text, /CTO/);
});

test("an open question asked again of another seat is that seat's: the first owes nothing", async () => {
  const seats = [...SEATS, { id: "pos-9", kind: "bot", actor: "lark", path: "organization/positions/finance-lead/about.md", parent: "pos-1", title: "Finance Lead" }];
  const w = world({ presence: "on", seats });
  w.put("organization/positions/finance-lead/about.md", "---\ntitle: Finance Lead\n---\n");
  await w.ask({ kind: "money" });
  assert.match((await w.ask({ kind: "money", seat: "finance-lead" })).text, /^asked: Finance Lead/);
  assert.match((await w.ask({ kind: "money" })).text, /^waiting: Finance Lead/, "and stays it");
  assert.deepEqual(w.asks().map((line) => line.to), ["role:pos-3", "role:pos-9"]);
  assert.deepEqual(w.threads().sort(), ["closed", "waiting"]);
  const { id } = w.rows()[0];
  w.as(ROOK);
  assert.match((await w.call({ ...ANSWER, id })).text, /only the bot that holds Finance Lead/);
  w.as({ bot: "lark", botName: "Lark", name: "Ivy", mail: "ivy-via-lark-1a2b" });
  assert.match((await w.call({ ...ANSWER, id })).text, /^recorded/);
});

test("a question its lead closed with no answer is asked again", async () => {
  const w = world({ presence: "on" });
  await w.ask({ kind: "money" });
  const body = w.objects.get(MAIL_PATH).text;
  const closed = mail.appendMail(body, { from: "rook", app: "Context", at: "2026-12-28T16:00:00.000Z", to: "everyone", mailKind: "close", replyTo: w.asks()[0].at, text: "Not now." });
  // A raw put skips the collaboration document that the next read would sync over it; drop that copy so the edit stands.
  w.put(MAIL_PATH, comments.applyChanges(body, closed.changes));
  for (const key of [...w.objects.keys()]) if (key.startsWith(".context/")) w.objects.delete(key);
  assert.match((await w.ask({ kind: "money" })).text, /^asked: CTO/);
  assert.equal(w.asks().length, 2);
});

test("the same question asked twice at once is one question, with the answer one of them got", async () => {
  const w = world({ presence: "on" });
  const said = await Promise.all([w.ask(), w.ask()]);
  assert.deepEqual(said.map((each) => each.isError), [false, false], JSON.stringify(said));
  assert.equal(w.rows().length, 1);
  assert.equal(w.asks().length, 1);
});

test("a lead that is paused is said to be, when only it can answer", async () => {
  assert.match((await world().ask({ kind: "money" })).text, /^asked: .*CTO can't be reached now \(it is paused\).*send_to_human/s);
});

test("an org chart that can't be read is said to be, and is not taken for one with no lead", async () => {
  const w = world({ seats: null });
  for (const more of [{}, { seat: "cto", kind: "money" }]) assert.match((await w.ask(more)).text, /org chart can't be read here/);
  assert.equal(w.rows().length, 0);
});

test("a bot in several positions is asked for by the one that has another above it", async () => {
  const seats = [...SEATS, { id: "pos-30", kind: "bot", actor: "wren", path: "organization/positions/closer-two/about.md", parent: "pos-25", title: "Second" }];
  briefOf(await world({ seats }).ask());
});

test("a stand-in can't answer another project's question", async () => {
  const w = world();
  const brief = briefOf(await w.ask());
  assert.match((await w.call({ op: "open", ...brief, project: "other" })).text, /has no question/);
});

test("an ordinary save can't write, change or drop an answer", async () => {
  const w = world();
  await w.call({ ...ANSWER, ...briefOf(await w.ask()) });
  const { id } = w.rows()[0];
  const save = async (rows) => (await toolWriteSheetRows(...w.access, { path: DECISIONS, rows })).content[0].text;
  assert.match(await save({ update: { match: { id }, set: { answer: "Yes" } } }), /another answer.*ask_lead alone/);
  assert.match(await save({ append: [{ id: "q-mine", state: "answered", rule: "Anything goes" }] }), /not an answer ask_lead recorded/);
  assert.match(await save({ delete: { match: { id } } }), /would be dropped/);
  assert.equal(w.rows()[0].answer, ANSWER.answer);
  assert.match(decisionRowsProblem(DECISIONS, null, `${HEADER}q-1,,,,,,,answered,Yes,,,,,\n`), /not an answer/);
  assert.match(decisionRowsProblem(DECISIONS, w.objects.get(DECISIONS).text, "id:text\n"), /would be dropped/, "nor by taking its columns away");
  assert.equal(decisionRowsProblem("projects/x/decisions.csv", null, "date,choice\n2026,Blue\n"), null, "a sheet of somebody's own is left alone");
  assert.equal(decisionRowsProblem(DECISIONS, `${HEADER}q-1,too,few\n`, w.objects.get(DECISIONS).text), null, "a broken sheet can be put right");
  assert.match(decisionRowsProblem(DECISIONS, w.objects.get(DECISIONS).text, `${HEADER}q-1,too,few\n`), /not read back whole/);
  const [first, one] = w.objects.get(DECISIONS).text.split("\n");
  assert.match(decisionRowsProblem(DECISIONS, w.objects.get(DECISIONS).text, `${first}\n${one}\n${one}\n`), /not an answer/, "nor by writing it twice");
  assert.equal(decisionRowsProblem("data/decisions.csv", null, `${HEADER}q-1,,,,,,,,,,,,,\n`), null);
});

test("who decides: the seat above, the one named, never your own", async () => {
  const w = world();
  assert.match((await w.ask({ seat: "closer" })).text, /holds closer itself/);
  assert.match((await w.ask({ seat: "nobody-here" })).text, /no organization\/positions/);
  assert.match((await w.ask({ seat: "company-lead", kind: "money" })).text, /no bot holds Company lead.*send_to_human/);
  assert.equal(w.rows().length, 0);
  briefOf(await w.ask({ seat: "company-lead" }));
  assert.equal(w.rows()[0].seat, "company-lead");
  w.as(undefined);
  assert.match((await w.ask({ question: "Another?" })).text, /no lead was found/);
});

test("a lead whose position this login can't open is not named to it", async () => {
  const w = world();
  w.pin("organization/positions/cto/about.md", "private");
  const said = await w.ask();
  assert.match(said.text, /no lead was found/);
  assert.doesNotMatch(said.text, /CTO|rook/i);
});

test("when it can't be told whether the lead is awake, a stand-in answers", async () => {
  briefOf(await world({ presence: null }).ask());
});

test("a sheet that doesn't read back whole is not taken for one with no answers", async () => {
  const w = world();
  w.put(DECISIONS, `${HEADER}q-1,too,few\n`);
  assert.match((await w.ask()).text, /does not read back whole/);
});

test("calls that say too little or too much are told what is wrong", () => {
  for (const [args, why] of [
    [{ op: "tell", project: "x" }, /needs op/],
    [{ op: "ask", project: "x", question: "?" }, /needs kind/],
    [{ op: "ask", project: "x", question: "?", kind: "other" }, /kind is "choice", "access"/],
    [{ op: "ask", project: "x", question: "q".repeat(1001), kind: "choice" }, /over 1000/],
    [{ op: "ask", project: "../x", question: "?", kind: "choice" }, /project is its folder/],
    [{ op: "answer", project: "x", id: "q", answer: "a", reason: "r" }, /needs rule/],
    [{ op: "answer", project: "x", id: "q", refer: "access", reason: "r" }, /needs ticket/],
    [{ op: "answer", project: "x", id: "q", ticket: "t", refer: "choice", reason: "r" }, /refer is/],
    [{ op: "open", project: "x", id: "q", ticket: "t", kind: "choice" }, /does not take kind/],
  ]) assert.match(readAskLead(args).error ?? "no error", why);
});

test("the run cell reads back as written, questions match by their words, and write's action carries ask_lead", async () => {
  const run = { ticket: "a".repeat(64), to: "wren", asked: "2026-12-28T15:00:00.000Z" };
  assert.deepEqual(readRun(writeRun(run)), run);
  assert.equal(sameQuestion("Ship it?", "ship  IT"), true);
  assert.equal(sameQuestion("?", "!"), false);
  const args = { op: "ask", project: "gate", question: QUESTION, kind: "choice" };
  const { params, error } = translateV2Params({ name: "write", arguments: { action: "ask_lead", args } });
  assert.equal(error, undefined);
  assert.deepEqual([params.name, params.arguments.path, params.arguments.ask_lead], ["write_note", DECISIONS, args]);
  const w = world();
  const said = await callTool("write_note", { path: DECISIONS, ask_lead: { op: "ask", project: "gate" } }, w.store, "team", {});
  assert.match(said.content[0].text, /ask_lead ask needs question/);
});

test("when a project turns private its open question moves out of the organization sheet, and back when shared", async () => {
  const w = world();
  const said = await w.ask();
  const brief = briefOf(said);
  assert.equal(w.rows().length, 1, "asked while shared: the row is in the organization sheet");
  const OWN = "projects/gate/decisions.csv";
  w.pin("projects/gate/about.md", "private");
  w.access[1] = "private";
  const again = await w.ask();
  assert.equal(again.isError, false, again.text);
  assert.equal(w.rows().length, 0, "nothing about the private project stays in the shared sheet");
  assert.equal(w.rows(OWN).length, 1, "its row is now in the project's own sheet");
  assert.equal(w.rows(OWN)[0].id, brief.id);
  w.pin(OWN, "private"); // as the save of the new private sheet records it
  w.pin(MAIL_PATH, "private"); // and the project's mail is private too
  // The question still opens (with the ticket from the latest brief) and its answer is recorded in the private sheet.
  const current = /Give this to a new subagent/.test(again.text) ? briefOf(again) : brief;
  const answered = await w.call({ op: "answer", id: current.id, ticket: current.ticket, answer: "No, one at a time.", rule: "Fixes to saving notes ship one at a time.", reason: "Easier to undo." });
  assert.match(answered.text, /^recorded:/, answered.text);
  assert.equal(w.rows(OWN)[0].state, "answered");
  // Becoming shared again brings the row into the organizations sheet.
  w.access[3] = new PrivacyOverrides();
  w.access[1] = "team";
  const third = await w.ask();
  assert.match(third.text, /^already answered/, third.text);
  assert.equal(w.rows().length, 1, "the shared sheet has the answered row");
  assert.equal(w.rows(OWN).length, 0, "the project sheet no longer duplicates it");
});

test("a visibility flip merges filled cells and refuses conflicting copies instead of dropping one", async () => {
  const w = world();
  const brief = briefOf(await w.ask());
  await w.call({ ...ANSWER, ...brief });
  w.pin("projects/gate/about.md", "private");
  w.access[1] = "private";
  assert.match((await w.ask()).text, /^already answered/);
  const OWN = "projects/gate/decisions.csv";
  const own = w.rows(OWN);
  assert.equal(own.length, 1);
  w.pin(OWN, "private"); // as the migration's save records it
  // A copy left in the shared sheet with an overturn fills the empty cell in the private copy.
  const overturned = { ...own[0], overturned: "Ship them separately." };
  w.put(DECISIONS, serializeSheet({ ...parseSheet(w.objects.get(OWN).text), rows: [overturned] }));
  await w.ask();
  assert.equal(w.rows(DECISIONS).length, 0);
  assert.equal(w.rows(OWN)[0].overturned, "Ship them separately.");
  // Both copies filled differently: neither edit is newer by any clock here, so the call refuses and changes nothing.
  const left = w.objects.get(OWN).text;
  w.put(OWN, serializeSheet({ ...parseSheet(left), rows: [{ ...w.rows(OWN)[0], overturned: "private edit" }] }));
  w.put(DECISIONS, serializeSheet({ ...parseSheet(left), rows: [{ ...overturned, overturned: "shared edit" }] }));
  const conflict = await w.ask();
  assert.equal(conflict.isError, true);
  assert.match(conflict.text, /conflicting copies of this project's decisions/);
  assert.equal(w.rows(DECISIONS).length, 1);
  assert.equal(w.rows(OWN)[0].overturned, "private edit");
});

test("a visibility flip with a still-private own sheet refuses instead of silently skipping its rows", async () => {
  const w = world();
  w.pin("projects/gate/about.md", "private");
  w.access[1] = "private";
  const OWN = "projects/gate/decisions.csv";
  briefOf(await w.ask());
  w.pin(OWN, "private"); // as the private save records it
  w.access[3].delete("projects/gate/about.md");
  w.access[1] = "team";
  const hidden = await w.ask({ question: "Another question?" });
  assert.equal(hidden.isError, true);
  assert.match(hidden.text, /cannot be read here/);
  assert.equal(w.rows(OWN).length, 1, "its row was not lost");
});

test("the decisions guard covers custom project roots and case variants", () => {
  const row = `${HEADER}q-1,,,,,,,answered,Yes,,,,,\n`;
  assert.match(decisionRowsProblem("Work/Projects/Gate/decisions.csv", null, row), /not an answer/);
  assert.match(decisionRowsProblem("2 - Projects/Gate/Decisions.csv", null, row), /not an answer/);
  assert.equal(decisionRowsProblem("data/decisions.csv", null, row), null, "an ordinary sheet of that name is left alone");
});
