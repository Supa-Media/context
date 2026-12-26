import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { alarm, baselineQuery, fileIssue, jumps, recentQuery, statementsQuery } from "./row-read-alarm.mjs";

/** Hours of an op's usual: rows and calls an hour. */
const hours = (op, rows, calls, n = 48) => Array.from({ length: n }, (_, hour) => ({ op, hour, rows_read: String(rows), calls: String(calls) }));
const now = (op, rows, calls, points = 5) => ({ op, rows_read: String(rows), calls: String(calls), points: String(points) });

test("the night of Dec 25: a check-in reading 1M rows is a jump, named with its statement and where it is written", () => {
  const jumped = jumps([now("ws.bots.check", 72_000_000, 72)], hours("ws.bots.check", 2_400_000, 137));
  assert.equal(jumped.length, 1);
  const words = alarm({
    jumped,
    statements: [
      { op: "ws.bots.check", shape: "SELECT * FROM ws_access WHERE instr(grantees, ?)", rows_read: "70000000" },
      { op: "ws.open", shape: "SELECT 1", rows_read: "90000000" },
    ],
    where: () => "apps/mcp/src/workspaceStore/accessRows.js:10 judgedNaming()",
  });
  assert.match(words, /`ws\.bots\.check` read 72\.0M rows, usually 600\.0k/);
  assert.match(words, /Rows a call: 1\.0M, usually 17\.5k/);
  assert.match(words, /70\.0M rows: `SELECT \* FROM ws_access.*accessRows\.js:10 judgedNaming\(\)/);
  assert.doesNotMatch(words, /SELECT 1/);
});

test("the same query run far more often is a jump too", () => {
  const [jumped] = jumps([now("page_list", 200_000_000, 20_000)], hours("page_list", 4_000_000, 400));
  assert.equal(jumped.calls, 20_000);
  assert.equal(jumped.usualCalls, 100);
});

test("a busy quarter hour, a big op at its usual and one odd call are not jumps", () => {
  assert.deepEqual(jumps([now("ws.rows.manifest", 16_000_000, 1_800)], hours("ws.rows.manifest", 4_000_000, 1_000)), []);
  assert.deepEqual(jumps([now("ws.search", 60_000_000, 900)], hours("ws.search", 120_000_000, 1_800)), []);
  assert.deepEqual(jumps([now("ws.asks.list", 40_000_000, 1, 2)], hours("ws.asks.list", 400_000, 10)), []);
});

test("one bad day in the week does not become the usual", () => {
  const week = [...hours("ws.bots.check", 2_400_000, 137, 140), ...hours("ws.bots.check", 280_000_000, 280, 28)];
  assert.equal(jumps([now("ws.bots.check", 72_000_000, 72)], week).length, 1);
});

test("an op never seen before is judged against nothing", () => {
  const jumped = jumps([now("ws.new", 30_000_000, 10)], []);
  assert.equal(jumped.length, 1);
  assert.match(alarm({ jumped, statements: [], where: () => "" }), /usually none[\s\S]*No single statement/);
});

test("the report names the commit that was deployed, never the one this check ran at", () => {
  const jumped = jumps([now("ws.new", 30_000_000, 10)], []);
  const said = (commit) => alarm({ jumped, statements: [], where: () => "", commit, repo: "o/r" });
  assert.match(said("a".repeat(40)), /The deploy it checked put \[aaaaaaaa\]\(https:\/\/github\.com\/o\/r\/commit\/a{40}\) live\./);
  assert.doesNotMatch(said(null), /deploy it checked/);
  // The run is always of main, so its own commit is only main's newest: the deploy hands its commit over.
  const file = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(file(".github/workflows/deploy-production.yml"), /row-read-alarm\.yml .*-f commit="\$DEPLOY_SHA"/);
  assert.match(file(".github/workflows/row-read-alarm.yml"), /DEPLOYED_COMMIT: \$\{\{ inputs\.commit \}\}/);
  assert.doesNotMatch(file("scripts/row-read-alarm.mjs"), /GITHUB_SHA/);
});

test("nothing jumped says nothing, and the queries take only known names", () => {
  assert.equal(alarm({ jumped: [], statements: [], where: () => "" }), "");
  assert.throws(() => recentQuery("mcp_entry; DROP"), /dataset/);
  for (const query of [baselineQuery, statementsQuery]) assert.throws(() => query("context_calls", ["x' OR '1'='1"]), /invalid op/);
});

test("a jump opens one issue, the next adds to it, and a clean check closes it", () => {
  const run = (words, open) => {
    const asked = [];
    const did = fileIssue({ words, file: "report.md", gh: (args) => (asked.push(args.slice(0, 3).join(" ")), args[1] === "list" ? JSON.stringify(open) : "") });
    return [did, asked.slice(1)];
  };
  assert.deepEqual(run("jumped", []), ["opened", ["label create row-read-alarm", "issue create --title"]]);
  assert.deepEqual(run("jumped", [{ number: 7 }]), ["added", ["issue comment 7"]]);
  assert.deepEqual(run("", [{ number: 7 }]), ["closed", ["issue close 7"]]);
  assert.deepEqual(run("", []), ["nothing to say", []]);
});
