// A project's step checked by a fresh subagent for the seat it names (`src/tools/notes/seatCheck.js`,
// `src/projects/seatSteps.js`; docs/decisions/app-and-console/seat-checks.md).
//
// Sabotage: each of these, tried, fails the test named after it.
//  1. `seatStepProblem` not called in `write.js` → "an ordinary save can't mark".
//  2. The ticket's hash not compared in `openCheck` → "a ticket works once".
//  3. `mailVerdict` skipped → "a pass is recorded and mailed".
//  5. The ticket hashed without its seat and version → "a check ends when what it was asked about changes".
//  6. `mailTier` answering {} → "never seen by more people".
//  4. The `check (…)` line not looked for before mailing → "a verdict sent again".
import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { readRun, seatStepProblem, writeRun } from "../src/projects/seatSteps.js";
import { parseSheet } from "../src/sheets/csv.js";
import { lifecycleCopy } from "../src/projects/lifecycleOnCreate.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { callTool } from "../src/tools/dispatch.js";
import { readSeatCheck, toolSeatCheck } from "../src/tools/notes/seatCheck.js";
import { toolWriteSheetRows } from "../src/tools/notes/sheetRows.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { translateV2Params } from "../src/tools/v2/translate.js";
import { currentSteps, lifecycleSteps, unblockNote } from "../src/projects/object/lifecycleAsks.js";
import { withServedTree } from "./servedTree.mjs";

const HEAD = "id:text,step:text,type:text,seat:text,owner:text,done when:text,check:text,state:text,by:text,at:text,link:text";
const SHEET = [
  HEAD,
  "code,Build it,blocking,,Wren,built,,active,Wren,,https://github.com/example-org/example-repo/pull/12",
  "code-check,Code approved,subagent approval,cto,Wren,looks fine to me,,waiting,,,",
  "qa,Tested,subagent approval,nobody-here,Wren,works,,waiting,,,",
  "",
].join("\n");
const TEMPLATE = [
  "id:text,step:text,type:text,seat:text,owner:text,done when:text,check:text",
  "code-check,Code approved,subagent approval,cto,project builder,no serious finding,Read the code guide",
  "",
].join("\n");
const FOLDERS = ["projects", "organization"].map((prefix) => ({ prefix, visibility: "team" }));
const RULES = FOLDERS.map(({ prefix, visibility }) => ({ prefix, vis: visibility }));
const VERSION = "https://github.com/example-org/example-repo/pull/12 at 1a2b3c4d";
const SHEET_PATH = "projects/gate/lifecycle.csv";
const MAIL_PATH = "projects/gate/mail.md";

function world() {
  const objects = new Map();
  const failing = new Map();
  const pinned = [];
  let etag = 0;
  const base = {
    actor: { workspaceId: "ws_one", workspaceSlug: "supa", name: "@wren", role: "editor" },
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
  const put = (key, text) => objects.set(key, { etag: `e${(etag += 1)}`, text });
  put("projects/lifecycle.csv", TEMPLATE);
  put(SHEET_PATH, SHEET);
  put("projects/gate/about.md", "---\ntitle: Gate\nstatus: in progress\n---\n# Gate\n");
  put("organization/positions/cto/about.md", "---\ntitle: CTO\n---\n# CTO\n");
  const overrides = new PrivacyOverrides();
  const access = [store, "team", RULES, overrides];
  let clock = Date.parse("2026-12-28T15:00:00.000Z");
  const now = () => new Date((clock += 60_000)).toISOString();
  return {
    objects,
    failing,
    pinned,
    access,
    pin: (path, tier) => overrides.set(path, tier),
    put,
    check: async (args) => {
      const result = await toolSeatCheck(...access, { seat_check: { project: "gate", step: "code-check", ...args } }, {}, now);
      return { text: result.content.map((part) => part.text).join("\n"), isError: result.isError === true };
    },
    row: (id = "code-check") => parseSheet(objects.get(SHEET_PATH).text).rows.find((each) => each.id === id),
    lines: () => mail.parseMail(objects.get(MAIL_PATH)?.text ?? "").events.filter((event) => event.kind === "mail"),
  };
}

const ticketIn = (said) => /"ticket":"([0-9a-f]+)"/.exec(said.text)[1];
const started = async (w, version = VERSION) => {
  const said = await w.check({ op: "start", version });
  assert.equal(said.isError, false, said.text);
  return ticketIn(said);
};

test("start names the seat, not a bot, and keeps only the ticket's hash", async () => {
  const w = world();
  const said = await w.check({ op: "start", version: VERSION });
  assert.match(said.text, /You are the CTO subagent for one check/);
  assert.match(said.text, /"context":"@supa"/);
  const row = w.row();
  assert.deepEqual([row.state, row.link, row.by], ["active", VERSION, "CTO subagent, started by @wren"]);
  assert.match(row.check_run, /^ticket [0-9a-f]{64} · fails 0$/);
  assert.ok(!w.objects.get(SHEET_PATH).text.includes(ticketIn(said)), "the ticket itself is not in the sheet");
});

test("the subagent is asked the template's question, with the project's own words beside it", async () => {
  const w = world();
  const said = await w.check({ op: "open", ticket: await started(w) });
  assert.equal(said.isError, false, said.text);
  assert.match(said.text, /It passes only when: no serious finding/);
  assert.match(said.text, /This project also asks: looks fine to me/);
  assert.match(said.text, /How: Read the code guide/);
  assert.ok(said.text.includes(`Check only this version: ${VERSION}`));
  assert.match(said.text, /organization\/positions\/cto\/about\.md/);
  assert.match(said.text, /write \{"action":"seat_check","context":"@supa","args":\{"op":"verdict"/, "its answer names the workspace too");
  w.objects.delete("projects/lifecycle.csv");
  const alone = await w.check({ op: "open", ticket: await started(w) });
  assert.match(alone.text, /No template here has this step.*project's own words/);
});

test("a check ends when what it was asked about changes: a verdict never lands on another version", async () => {
  for (const set of [{ link: `${VERSION}ff` }, { state: "waiting" }, { seat: "cfo" }, { state: "skipped", link: "Said yes" }]) {
    const w = world();
    w.put("organization/positions/cfo/about.md", "---\ntitle: CFO\n---\n# CFO\n");
    const ticket = await started(w);
    await toolWriteSheetRows(...w.access, { path: SHEET_PATH, rows: { update: { match: { id: "code-check" }, set } } });
    const before = { ...w.row() };
    assert.match((await w.check({ op: "verdict", ticket, result: "pass", reasons: "ok" })).text, /its row or the note it checks was changed/);
    assert.deepEqual(w.row(), before);
    assert.equal(w.lines().length, 0);
  }
});

test("a note is checked as it read at the start", async () => {
  const w = world();
  const version = "projects/gate/brief.md";
  assert.match((await w.check({ op: "start", version })).text, /not found: projects\/gate\/brief\.md/);
  w.put(version, "# Plan\n");
  const begin = async () => ticketIn(await w.check({ op: "start", version }));
  const old = await begin();
  w.put(version, "# Another plan\n");
  assert.match((await w.check({ op: "verdict", ticket: old, result: "pass", reasons: "ok" })).text, /the note it checks was changed/);
  assert.equal((await w.check({ op: "verdict", ticket: await begin(), result: "pass", reasons: "ok" })).isError, false);
  assert.equal(w.row().state, "done");
});

test("a start leaves a passed or a skipped step as it is", async () => {
  const w = world();
  await w.check({ op: "verdict", ticket: await started(w), result: "pass", reasons: "ok" });
  assert.match((await w.check({ op: "start", version: VERSION })).text, /already passed at this version/);
  assert.equal(w.row().state, "done");
  await started(w, `${VERSION}ff`);
  await toolWriteSheetRows(...w.access, { path: SHEET_PATH, rows: { update: { match: { id: "code-check" }, set: { state: "skipped", link: "Said yes" } } } });
  assert.match((await w.check({ op: "start", version: VERSION })).text, /is skipped: Said yes/);
  assert.equal(w.row().link, "Said yes");
});

test("a bot known by its mailbox gets the verdict itself", async () => {
  const w = world();
  const [store] = w.access;
  const asked = [];
  store.mail = { get: async (id) => (asked.push(id), null) };
  await callTool("write_note", { path: SHEET_PATH, mailbox: "mb-1", seat_check: { op: "start", project: "gate", step: "code-check", version: VERSION } }, store, "team", {});
  assert.ok(asked.includes("mb-1"), "its mailbox is what says which bot it is");
});

test("a verdict is never seen by more people than its project", async () => {
  const w = world();
  for (const path of [SHEET_PATH, "projects/gate/about.md"]) w.pin(path, "private");
  w.access[1] = "private";
  assert.equal((await w.check({ op: "verdict", ticket: await started(w), result: "fail", reasons: "Secret" })).isError, false);
  assert.ok(w.pinned.some((asked) => asked.includes(MAIL_PATH) && asked.includes("private")), `the mail was made private: ${w.pinned}`);
  w.pin(MAIL_PATH, "private");
  assert.equal((await w.check({ op: "start", version: VERSION })).isError, false);
  assert.equal(w.lines().length, 2);
  w.pin(MAIL_PATH, "team");
  const ticket = await started(w);
  assert.match((await w.check({ op: "verdict", ticket, result: "fail", reasons: "Secret" })).text, /nothing was recorded.*seen by more people/);
  assert.equal(w.lines().length, 2);
  w.pin(SHEET_PATH, "@leads");
  assert.match((await w.check({ op: "start", version: VERSION })).text, /would be seen by more people/);
});

test("a private position's title is not written into a project more people see", async () => {
  const w = world();
  w.pin("organization/positions/cto/about.md", "private");
  w.put("organization/positions/cto/about.md", "---\ntitle: Hidden Name\n---\n");
  w.access[1] = "private";
  const said = await w.check({ op: "start", version: VERSION });
  assert.equal(said.isError, false, said.text);
  assert.equal(w.row().by, "cto subagent, started by @wren");
});

test("a verdict sent again after it was recorded is told so", async () => {
  const w = world();
  const ticket = await started(w);
  const answer = { op: "verdict", ticket, result: "pass", reasons: "ok" };
  await w.check(answer);
  assert.match((await w.check(answer)).text, /^already recorded: code-check is done/);
  assert.equal(w.lines().length, 2);
});

test("somebody else's save in between is read again, for the row and for the mail", async () => {
  for (const path of [SHEET_PATH, MAIL_PATH]) {
    const w = world();
    w.put(MAIL_PATH, "# Mail with Gate\n");
    const ticket = await started(w);
    w.failing.set(path, 1);
    const said = await w.check({ op: "verdict", ticket, result: "pass", reasons: "ok" });
    assert.equal(said.isError, false, `${path}: ${said.text}`);
    assert.equal(w.row().state, "done");
    assert.equal(w.lines().length, 2);
  }
});

test("the same verdict sent twice at once is recorded once, and both are told so", async () => {
  const w = world();
  const answer = { op: "verdict", ticket: await started(w), result: "fail", reasons: "Leaks" };
  const both = await Promise.all([w.check(answer), w.check(answer)]);
  for (const said of both) assert.match(said.text, /^(already )?recorded: code-check is failed/);
  assert.equal(w.row().check_run, "fails 1");
  assert.equal(w.lines().length, 2);
});

test("a sheet headed in capitals works the same", async () => {
  const w = world();
  w.put(SHEET_PATH, SHEET.replace("type:text,seat:text", "Type:text,Seat:text").replace("state:text", "State:text"));
  await w.check({ op: "verdict", ticket: await started(w), result: "pass", reasons: "ok" });
  assert.equal(w.row().State, "done");
  assert.match(seatStepProblem(SHEET_PATH, null, w.objects.get(SHEET_PATH).text), /approved by a seat/);
});

test("write_note carries seat_check to the check", async () => {
  const w = world();
  const [store] = w.access;
  const args = { path: SHEET_PATH, seat_check: { op: "start", project: "gate", step: "code", version: VERSION } };
  const said = await callTool("write_note", args, store, "team", {});
  assert.match(said.content[0].text, /not a seat's step/);
});

test("a pass is recorded and mailed from the seat to whoever ran it, and nobody owes an answer", async () => {
  const w = world();
  const said = await w.check({ op: "verdict", ticket: await started(w), result: "pass", reasons: "Read every file; no serious finding." });
  assert.equal(said.isError, false, said.text);
  const row = w.row();
  assert.deepEqual([row.state, row.by, row.link, row.check_run], ["done", "CTO subagent, run by @wren", VERSION, "fails 0"]);
  const [line, close] = w.lines();
  assert.deepEqual([line.from, line.to, line.app, close.mailKind], ["cto-subagent", "everyone", "Context", "close"]);
  assert.match(line.text, /CTO subagent: PASS on https:\S+ at 1a2b3c4d\. Run by @wren\./);
  assert.match(line.text, /no serious finding/);
  const [thread] = mailThreads.threadsOf(mail.parseMail(w.objects.get(MAIL_PATH).text).events);
  assert.deepEqual([thread.state, thread.waitingOn], ["closed", null]);
});

test("the verdict goes to the bot that started the check, whoever's login sends it", async () => {
  const w = world();
  const [store] = w.access;
  store.actor = { ...store.actor, helper: { bot: "kite", botName: "Kite", name: "Fern", mail: "fern-via-kite-1a2b" } };
  const ticket = await started(w);
  store.actor = { ...store.actor, helper: undefined, name: "@nora" };
  await w.check({ op: "verdict", ticket, result: "pass", reasons: "ok" });
  assert.equal(w.lines()[0].to, "kite");
  const [thread] = mailThreads.threadsOf(mail.parseMail(w.objects.get(MAIL_PATH).text).events);
  assert.deepEqual([thread.state, thread.waitingOn], ["closed", null], "a verdict asks its bot for no answer");
  assert.equal(w.row().by, "CTO subagent, run by Kite");
});

test("a fail is recorded, mailed and counted, and the next check starts from it", async () => {
  const w = world();
  for (const count of [1, 2, 3]) {
    const said = await w.check({ op: "verdict", ticket: await started(w), result: "fail", reasons: `Finding ${count}` });
    assert.equal(said.isError, false, said.text);
    assert.deepEqual([w.row().state, w.row().check_run], ["failed", `fails ${count}`]);
  }
  assert.equal(w.lines().filter((line) => line.mailKind !== "close").length, 3, "every run is in the mail");
  assert.match((await w.check({ op: "start", version: VERSION })).text, /failed 3 times.*the seat of the project's lead/);
});

test("a ticket works once, and a newer one replaces it", async () => {
  const w = world();
  const first = await started(w);
  const second = await started(w);
  for (const ticket of [first, "0".repeat(32)]) {
    for (const args of [{ op: "open", ticket }, { op: "verdict", ticket, result: "pass", reasons: "ok" }]) assert.match((await w.check(args)).text, /this check is over/);
  }
  assert.equal(w.row().state, "active");
  assert.equal(w.lines().length, 0);
  assert.equal((await w.check({ op: "verdict", ticket: second, result: "pass", reasons: "ok" })).isError, false);
  assert.match((await w.check({ op: "verdict", ticket: second, result: "fail", reasons: "no" })).text, /this check is over/);
  assert.equal(w.row().state, "done");
});

test("a verdict sent again after its row could not be saved is mailed once, and can't change its answer", async () => {
  const w = world();
  const ticket = await started(w);
  w.failing.set(SHEET_PATH, 50);
  assert.equal((await w.check({ op: "verdict", ticket, result: "fail", reasons: "Leaks" })).isError, true);
  w.failing.set(SHEET_PATH, 0);
  assert.match((await w.check({ op: "verdict", ticket, result: "pass", reasons: "Fine now" })).text, /already answered fail/);
  assert.equal((await w.check({ op: "verdict", ticket, result: "fail", reasons: "Leaks" })).isError, false);
  assert.equal(w.row().state, "failed");
  assert.equal(w.lines().filter((line) => line.mailKind !== "close").length, 1);
});

test("a verdict that can't be mailed records nothing", async () => {
  const w = world();
  const ticket = await started(w);
  w.failing.set(MAIL_PATH, 50);
  assert.match((await w.check({ op: "verdict", ticket, result: "pass", reasons: "ok" })).text, /nothing was recorded/);
  assert.equal(w.row().state, "active");
});

test("an ordinary save can't mark a seat's step passed, but can skip it with the reason", async () => {
  const w = world();
  const rows = async (set, match = { id: "code-check" }) => {
    const result = await toolWriteSheetRows(...w.access, { path: SHEET_PATH, rows: { update: { match, set } } });
    return result.content.map((part) => part.text).join("\n");
  };
  assert.match(await rows({ state: "done", by: "Wren", link: VERSION }), /approved by a seat.*seat_check/);
  assert.match(await rows({ state: "done", type: "blocking", by: "Wren", link: VERSION }), /approved by a seat/, "nor by changing its type in the same save");
  assert.match(await rows({ type: "blocking" }), /its type stays/, "nor in the save before");
  const whole = await toolWriteNote(...w.access, { path: SHEET_PATH, content: w.objects.get(SHEET_PATH).text.replace("looks fine to me,,waiting,,,", `looks fine to me,,done,Wren,,${VERSION}`), expected_etag: w.objects.get(SHEET_PATH).etag });
  assert.match(whole.content[0].text, /approved by a seat/);
  assert.equal(w.row().state, "waiting");
  assert.match(await rows({ state: "done", link: VERSION }, { id: "code" }), /updated 1/, "a step no seat approves is as it was");
  assert.match(await rows({ state: "skipped", link: "Asked for directly" }), /updated 1/);
});

test("a passed step keeps the version it passed for", () => {
  const sheet = (link, owner = "Wren") => `${HEAD}\ncode-check,Code approved,subagent approval,cto,${owner},ok,,done,CTO subagent,,${link}\n`;
  assert.match(seatStepProblem(SHEET_PATH, sheet("projects/a.md"), sheet("projects/b.md")), /code-check is approved by a seat/);
  assert.equal(seatStepProblem(SHEET_PATH, sheet("projects/a.md"), sheet("projects/a.md", "Kite")), null, "another cell still saves");
  for (const [from, to] of [[",cto,", ",cfo,"], ["CTO subagent", "Wren"]]) assert.match(seatStepProblem(SHEET_PATH, sheet("a.md"), sheet("a.md").replace(from, to)), /approved by a seat/);
  assert.equal(seatStepProblem("projects/gate/budget.csv", null, sheet("projects/a.md")), null);
});

test("a check that can't be made says why", async () => {
  const w = world();
  assert.match((await w.check({ op: "start", version: VERSION, step: "code" })).text, /not a seat's step/);
  assert.match((await w.check({ op: "start", version: VERSION, step: "qa" })).text, /names seat "nobody-here"/);
  assert.match((await w.check({ op: "start", version: VERSION, step: "ship" })).text, /no step ship.*code, code-check, qa/);
  assert.match((await w.check({ op: "start", version: VERSION, project: "elsewhere" })).text, /not found/);
  assert.match((await w.check({ op: "start", version: "trust me" })).text, /version is a link to what is checked/);
  w.put("projects/gate/lifecycle.csv", `${SHEET}code-check,Twice,subagent approval,cto,Wren,ok,,waiting,,,\n`);
  assert.match((await w.check({ op: "start", version: VERSION })).text, /more than one step code-check/);
  assert.match((await w.check({ op: "start", version: VERSION, project: "inbox/gate" })).text, /no project folder/);
  for (const [args, why] of [
    [{ op: "start", project: "gate", step: "x", version: "v".repeat(501) }, /over 500/],
    [{ op: "verdict", project: "gate", step: "x", ticket: "t", result: "pass", reasons: "r".repeat(3001) }, /over 3000/],
    [{ op: "start", project: "gate", step: "x", version: "a.md", ticket: "t" }, /does not take ticket/],
    [{ op: "judge", project: "gate", step: "x" }, /needs op/],
    [{ op: "start", project: "gate", step: "x" }, /needs version/],
    [{ op: "start", project: "gate", step: "x", version: VERSION.split(" ")[0] }, /without its commit/],
    [{ op: "start", project: "../gate", step: "x", version: "a.md" }, /project is its folder/],
    [{ op: "verdict", project: "gate", step: "x", ticket: "t", result: "maybe", reasons: "r" }, /"pass" or "fail"/],
    [{ op: "verdict", project: "gate", step: "x", ticket: "t", result: "pass" }, /needs reasons/],
  ]) assert.match(readSeatCheck(args).error, why);
});

test("someone who can't open the project can't check it", async () => {
  const w = world();
  const [store, , , overrides] = w.access;
  const result = await toolSeatCheck(store, "team", [{ prefix: "projects", vis: "private" }], overrides, { seat_check: { op: "start", project: "gate", step: "code-check", version: VERSION } });
  assert.match(result.content[0].text, /^not found/);
});

test("the run cell reads back as written, and write's action carries it to write_note", () => {
  const ticket = "a".repeat(64);
  assert.deepEqual(readRun(writeRun({ ticket, to: "wren", fails: 2 })), { ticket, to: "wren", fails: 2 });
  assert.deepEqual(readRun(""), { ticket: null, to: null, fails: 0 });
  const args = { op: "start", project: "projects/gate", step: "code-check", version: VERSION };
  const { params, error } = translateV2Params({ name: "write", arguments: { action: "seat_check", args } });
  assert.equal(error, undefined);
  assert.deepEqual([params.name, params.arguments.path, params.arguments.seat_check], ["write_note", SHEET_PATH, args]);
});

test("the owner of a seat's step is told to run its check, never to set it done, whatever its prompt says", () => {
  const [step] = lifecycleSteps(`id,step,type,seat,owner,prompt\ncode-check,Code approved,subagent approval,cto,Wren,"Do it, then set this row to done"\n`);
  for (const [state, says] of [["waiting", /^write action/], ["active", /^wait for its verdict if/], ["failed", /^fix what its last check found/]]) {
    const { action } = unblockNote({ step: step.id, stepName: step.step, owner: step.owner, doneWhen: "", prompt: step.prompt, state }, ["owner"]);
    assert.match(action, says);
    assert.match(action, /seat_check, op start, step code-check/);
    assert.doesNotMatch(action, /to done|record the result/);
  }
});

test("a new project's copy keeps no check of the template's", () => {
  const copy = lifecycleCopy("id,step,type,seat,check_run\ncode-check,Code approved,subagent approval,cto,fails 2\n");
  assert.equal(parseSheet(copy).rows[0].check_run, "");
});

const plan = [
  "id,step,type,assignee,estimate_min:number,state,depends_on,blocked_by,done_when,instructions,evidence",
  "mix,Mix,work,builder,30,done,,,clear,,projects/gate/mix.md",
  "venue,Venue,decision,@wren,5,pending,,Budget pending,signed,,",
  "code-check,Listen,review,subagent:cto,10,pending,mix,,no clipping,test headphones,",
  'show,Perform,work,position:producer,60,pending,"venue,code-check",,finished,,',
].join("\n");

test("graph steps queue independently and preserve the eleven columns on creation", () => {
  const copy = parseSheet(lifecycleCopy(plan, { builder: "Wren" }));
  assert.equal(copy.columns.length, 11);
  assert.deepEqual(copy.rows.map(row => row.state), ["ready", "blocked", "pending", "pending"]);
  assert.equal(copy.rows[0].evidence, "");
  const steps = lifecycleSteps(plan, "Wren", () => "Blue");
  const due = currentSteps(steps);
  assert.deepEqual(due.map(row => row.id), ["venue", "code-check"]);
  assert.deepEqual(due.map(row => row.owner), ["Wren", "Wren"]);
  assert.equal(steps.at(-1).owner, "Blue");
  assert.match(unblockNote({ ...due[0], stepName: "Venue" }, ["owner"]).action, /Budget pending/);
  assert.match(unblockNote({ ...due[1], stepName: "Listen" }, ["owner"]).action, /seat_check/);
});

test("a graph review needs a fresh verdict and cannot start before dependencies", async () => {
  const w = world();
  w.put(SHEET_PATH, plan.replace(",done,", ",active,"));
  assert.ok((await w.check({ op: "start", version: VERSION })).isError);
  w.put(SHEET_PATH, plan);
  assert.ok(seatStepProblem(SHEET_PATH, plan, plan.replace("10,pending", "10,done")));
  const ticket = await started(w);
  const open = await w.check({ op: "open", ticket });
  assert.match(open.text, /no clipping/);
  assert.match(open.text, /test headphones/);
  const result = await w.check({ op: "verdict", ticket, result: "pass", reasons: "No clipping" });
  assert.equal(result.isError, false);
  assert.equal(w.row().state, "done");
  assert.equal(w.row().evidence, VERSION);
  assert.equal(Object.keys(w.row()).length, 11);
});

test("only a stale failed check can lose its legacy digest, retaining the failure count", () => {
  const prior = "id,step,type,seat,done when,check,state,link,check_run\ncode-check,Listen,subagent approval,cto,no clipping,test headphones,failed,,ticket " + "a".repeat(64) + " · fails 2";
  const migrated = plan.replace("10,pending", "10,failed").replace("headphones,", "headphones,[check: fails 2]");
  assert.equal(seatStepProblem(SHEET_PATH, prior, migrated), null);
  assert.ok(seatStepProblem(SHEET_PATH, prior, migrated.replace("fails 2", "fails 1")));
  assert.ok(seatStepProblem(SHEET_PATH, prior.replace("failed", "active"), migrated.replace("failed", "active")));
  const completed = prior.split(",failed,")[0] + ",done,proof.md,";
  const done = migrated.replace("failed", "done").replace("[check: fails 2]", "proof.md");
  assert.equal(seatStepProblem(SHEET_PATH, completed, done), null);
  assert.ok(seatStepProblem(SHEET_PATH, completed, done.replace("proof.md", "other.md")));
});

test("computer checks bind one fresh helper to its own bot, project, step and version", async () => {
  const w = world();
  w.put(SHEET_PATH, plan);
  const store = w.access[0];
  const runner = { bot: "kite", owner: "first", runId: "starter", turn: true, startedAt: 1 };
  let execution = runner;
  store.turnTools = { execution: async () => execution };
  const said = await w.check({ op: "start", version: VERSION });
  assert.equal(said.isError, false, said.text);
  assert.match(said.text, /apart set to independent_review/);
  assert.match(said.text, /weight set to light/);
  const ticket = ticketIn(said);
  const open = () => w.check({ op: "open", ticket });
  const pass = () => w.check({ op: "verdict", ticket, result: "pass", reasons: "No clipping" });
  assert.ok((await open()).isError);
  const helper = { ...runner, turn: false, runId: "reviewer", startedAt: Date.parse("2026-12-28T16:00Z") };
  for (const patch of [{ runId: "starter" }, { bot: "peer" }, { owner: "second" }, { startedAt: 2 }, { turn: true }, { resumed: true }, { cloud: true }]) {
    execution = { ...helper, ...patch };
    assert.ok((await open()).isError);
  }
  execution = null;
  assert.ok((await open()).isError);
  execution = helper;
  assert.ok((await pass()).isError);
  assert.equal((await open()).isError, false);
  assert.equal((await open()).isError, false);
  execution = { ...helper, runId: "another" };
  assert.ok((await open()).isError);
  assert.ok((await pass()).isError);
  assert.equal(w.lines().length, 0);
  execution = helper;
  assert.equal((await pass()).isError, false);
  assert.match((await pass()).text, /already recorded/);
  assert.equal(w.row().state, "done");
  assert.match(w.lines()[0].text, /Independent computer helper [a-f0-9]{24}/);
  assert.ok(!w.lines()[0].text.includes(ticket));
  assert.equal(w.lines().length, 2);
});

test("a cloud helper retains its ticket path while an unavailable machine lookup cannot issue a check", async () => {
  const w = world();
  w.put(SHEET_PATH, plan);
  w.access[0].turnTools = { execution: async () => { throw new Error("offline"); } };
  assert.ok((await w.check({ op: "start", version: VERSION })).isError);
  w.access[0].turnTools.execution = async () => ({ cloud: true });
  const ticket = await started(w);
  assert.equal(ticket.length, 32);
  assert.equal((await w.check({ op: "open", ticket })).isError, false);
});
