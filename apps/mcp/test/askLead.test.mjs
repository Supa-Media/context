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

import mail from "../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { DECISIONS, decisionRowsProblem, HEADER, readRun, sameQuestion, writeRun } from "../src/projects/decisionSheet.js";
import { parseSheet } from "../src/sheets/csv.js";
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
const TALK = "inbox/mail/direct/pos-3--pos-25.md";

/** `presence` is what the workspace object says of the CTO's bot (`workspaceStore/mailReaders.js` `readerOf`). */
function world({ presence = "paused" } = {}) {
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
  const state = { presence };
  const sends = new Map();
  const chart = { ok: true, decision: { version: 1, record: { mailSeats: SEATS, links: [] } } };
  Object.defineProperty(store, "objectReading", { configurable: true, value: { client: { readDecision: async () => chart }, home: "object", scope: "team", names: [], workspaceId: "ws_one", userId: "user-1" } });
  store.objectMail = {
    readers: async (path, names) => (state.presence === null ? null : names.map((name) => ({ name, kind: "bot", sees: true, lastCheck: null, runtime: "tex", presence: state.presence, checksEvery: 60 }))),
    key: async (path, { sender, key, at, answer }) => {
      const id = `${path} ${sender} ${key}`;
      if (at === undefined) return sends.get(id) ?? null;
      sends.set(id, { at, answer: answer ?? null, times: 1 });
      return true;
    },
  };
  // The position mail's own questions, as the workspace object answers them for these two seats.
  const seatOfBot = (by) => (by === WREN.mail ? "pos-25" : "pos-3");
  store.objectBots = {
    position: async (op, { by, to } = {}) => (op === "acts" ? { ok: true, position: seatOfBot(by), ...(to ? { to, toBot: true, titles: {} } : {}) } : op === "candidates" ? { ok: true, items: [] } : null),
  };
  store.mailPositionChart = async (role) => {
    const positions = SEATS.map((seat) => ({ ...seat, aliases: [] }));
    return { chart: { positions, links: [] }, version: 1, issues: [], authorityStale: false, deliverySeat: positions.find((seat) => seat.id === role) };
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
  const [line] = w.lines(TALK);
  assert.deepEqual([line.to, line.mailKind], ["role:pos-3", "ask"]);
  assert.match(line.text, /Ship the two fixes together\?/);
  w.wait(29);
  assert.match((await w.ask()).text, /^waiting: CTO was asked/);
  assert.equal(w.lines(TALK).length, 1, "it is asked once");
  w.wait(2);
  const said = await w.ask();
  assert.match(said.text, /has not answered in 30 minutes/);
  await w.call({ ...ANSWER, ...briefOf(said) });
  assert.equal(w.rows().length, 1);
  assert.equal(w.rows()[0].decided_by, "stand-in for CTO");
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
  const lines = w.lines(TALK);
  assert.equal(lines.length, 2);
  assert.equal(lines[1].replyTo, lines[0].at);
  assert.match((await w.call({ ...ANSWER, answer: "Yes", id })).text, /^already answered by Rook/);
});

test("a stand-in is never started for access, money or what can't be undone, whoever is away and however long", async () => {
  for (const kind of ["access", "money", "irreversible"]) {
    const w = world();
    assert.match((await w.ask({ kind })).text, /^asked: .*Only CTO can answer this/s);
    w.wait(600);
    for (const again of [kind, "choice"]) assert.match((await w.ask({ kind: again })).text, /^waiting: .*Only CTO can answer this/, "nor by calling it a choice later");
    assert.equal(w.lines(TALK).length, 1);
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
  assert.equal(w.lines(TALK).length, 1);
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

test("an answer whose row could not be saved is mailed once, and can't change", async () => {
  const w = world();
  const brief = briefOf(await w.ask());
  w.failing.set(DECISIONS, 50);
  assert.equal((await w.call({ ...ANSWER, ...brief })).isError, true);
  w.failing.set(DECISIONS, 0);
  assert.match((await w.call({ ...ANSWER, ...brief, answer: "Yes" })).text, /already sent another answer/);
  assert.match((await w.call({ ...ANSWER, ...brief })).text, /^recorded/);
  assert.equal(w.lines().filter((line) => line.mailKind !== "close").length, 1);
});

test("a lead's mail that could not be sent is sent by the next call, once", async () => {
  const w = world({ presence: "on" });
  w.failing.set(TALK, 50);
  assert.match((await w.ask()).text, /could not be mailed.*make this same call again/s);
  w.failing.set(TALK, 0);
  assert.match((await w.ask()).text, /^asked: CTO/);
  assert.equal(w.lines(TALK).length, 1);
  assert.equal(w.rows().length, 1);
});

test("a private project's question stays in its folder, and only a stand-in is asked", async () => {
  const w = world({ presence: "on" });
  w.pin("projects/gate/about.md", "private");
  assert.match((await w.ask()).text, /not found/, "somebody who can't open it can't ask in it");
  w.access[1] = "private";
  const own = "projects/gate/decisions.csv";
  const brief = briefOf(await w.ask());
  assert.equal(w.objects.has(DECISIONS), false);
  assert.equal(w.objects.has(TALK), false);
  assert.ok(w.pinned.some((asked) => asked.includes(own) && asked.includes("private")), `the sheet was made private: ${w.pinned}`);
  w.pin(own, "private");
  assert.match((await w.call({ ...ANSWER, ...brief })).text, /^recorded/);
  assert.ok(w.pinned.some((asked) => asked.includes(MAIL_PATH) && asked.includes("private")));
  w.pin(MAIL_PATH, "private");
  assert.match((await w.ask({ question: "Delete the old table?", kind: "irreversible" })).text, /can't be asked there, and no stand-in/);
  assert.equal(w.rows(own).length, 1);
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
  const run = { ticket: "a".repeat(64), to: "wren", asked: "2026-12-28T15:00:00.000Z", mail: TALK, thread: "2026-12-28T15:00:01.000Z" };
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
