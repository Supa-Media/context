// A seat's check of a step with a host made of plain functions: no gateway, store or session. The whole path, through the
// gateway, is `apps/mcp/test/seatCheck.test.mjs` and `recordAnswer.test.mjs`.
import test from "node:test";
import assert from "node:assert/strict";

import { parseSheet } from "../../shared/src/sheetCsv.cjs";
import { readSeatCheck, seatCheck, seatCheckSchema } from "../seatCheck.js";

const VERSION = "https://github.com/example-org/example-repo/pull/12 at 1a2b3c4d";
const SHEET = `id:text,step:text,type:text,seat:text,owner:text,done when:text,state:text,by:text,at:text,link:text
code-check,Code approved,subagent approval,cto,Wren,looks fine,waiting,,,
later,Later,blocking,,Wren,done,waiting,,,
`;

test("a call that isn't whole is refused with what is missing", () => {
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

test("the schema names every argument a call may carry", () => {
  assert.deepEqual(Object.keys(seatCheckSchema().properties), ["op", "project", "step", "version", "ticket", "result", "reasons"]);
});

const steps = {
  cellOf: (row, name) => String(row[name] ?? "").trim(),
  graphReview: () => false,
  isSeatStep: (row) => row.type === "subagent approval",
  lifecycleGraph: () => ({ eligible: new Set() }),
  readRun: (cell) => JSON.parse(cell || '{"ticket":null,"to":null,"fails":0}'),
  writeRun: (run) => JSON.stringify(run),
  RUN_COLUMN: "check_run",
  FAILS_BEFORE_LEAD: 3,
};

/** A project of one sheet. `record` plays Context's step: it plans on a host that only looks, and saves what it is told. */
function project() {
  const files = new Map([["projects/gate/lifecycle.csv", SHEET]]);
  const saves = [];
  const recorded = [];
  let etag = 1;
  const looking = {
    steps, here: { context: "@example" }, now: () => "2026-12-30T15:00:00.000Z",
    say: (text) => ({ text }), refuse: (text) => ({ isError: true, text }),
    readSheet: async (path) => (files.has(path) ? { text: files.get(path), etag: `e${etag}` } : null),
    seat: async (slug) => ({ slug, title: "CTO" }),
    runner: async () => ({ name: "Wren", to: "wren" }),
    mayMail: () => ({}),
    identity: async (fields, found, version) => ({ ticket: "t1", hash: `${fields.ticket ?? "t1"} ${found.seat.slug} ${version}` }),
  };
  const host = {
    ...looking,
    save: async (save) => {
      saves.push(save.path);
      files.set(save.path, save.content);
      etag += 1;
      return {};
    },
    record: async (ask, plan) => {
      const next = await plan(await looking.readSheet(ask.sheet), looking);
      if (next.over) return { over: next.over, mailed: null, unasked: true };
      recorded.push({ ...ask, ...next });
      files.set(ask.sheet, next.content);
      return { saved: true, activity: true, mailed: true };
    },
    answered: async () => ({ line: { text: recorded.at(-1)?.line ?? "" }, newer: false }),
    finish: async () => "kept",
  };
  const ask = async (args) => {
    const { fields, error } = readSeatCheck({ project: "gate", step: "code-check", ...args });
    assert.equal(error, undefined);
    return seatCheck(fields, host);
  };
  return { ask, saves, recorded, files, row: () => parseSheet(files.get("projects/gate/lifecycle.csv")).rows[0] };
}

test("a check is started, read and answered, and Context is told only the one row and its line", async () => {
  const p = project();
  assert.match((await p.ask({ op: "start", version: VERSION })).text, /^started: code-check .*Give this to a new subagent/s);
  assert.deepEqual([p.row().state, p.saves.length], ["active", 1]);
  assert.match((await p.ask({ op: "open", ticket: "t1" })).text, /It passes only when: looks fine/);
  assert.match((await p.ask({ op: "verdict", ticket: "t1", result: "fail", reasons: "Leaks" })).text, /^recorded: code-check is failed, and Wren has the verdict/);
  assert.equal(p.saves.length, 1, "a verdict is saved by Context's step and never by the app");
  const [{ folder, sheet, row, seat, to, line, run }] = p.recorded;
  assert.deepEqual([folder, sheet, row, seat.slug, to], ["projects/gate", "projects/gate/lifecycle.csv", "code-check", "cto", "wren"]);
  assert.ok(line.endsWith(run));
  assert.match((await p.ask({ op: "verdict", ticket: "t1", result: "fail", reasons: "Leaks" })).text, /^already recorded: code-check is failed\. You are done\.$/);
});

test("a step that is no seat's, and a ticket that isn't the open one, are refused and nothing is recorded", async () => {
  const p = project();
  assert.match((await p.ask({ op: "start", step: "later", version: VERSION })).text, /not a seat's step/);
  await p.ask({ op: "start", version: VERSION });
  assert.match((await p.ask({ op: "verdict", ticket: "t2", result: "pass", reasons: "ok" })).text, /this check is over/);
  assert.deepEqual(p.recorded, []);
});
