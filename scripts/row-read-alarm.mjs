#!/usr/bin/env node
/**
 * Did a deploy make one kind of request read far more SQLite rows? (Dev2, 2026-12-26.) `deploy-production.yml` starts
 * `row-read-alarm.yml`, which runs this 20 minutes after a deploy: the last 15 minutes of each op against that op's own
 * usual 15 minutes, the median hour of the 7 days before. One op at 3 times its usual or more, and 20 million rows over it,
 * is a jump. Each jump names the op, whether it is called more or reads more a call, and the statements that read most
 * with the file and function that write them. The 15-minute cron removed on 2026-12-19 could name none of that.
 *
 * The limits come from replaying Dec 22 to 26, 2026: they fire on the Dec 25 night's jump (a bot's check-in,
 * 17,000 rows to a million) and on nothing else. At 10 million there were about eight false alarms a day.
 *
 * Reads `context_calls` as `mcp-row-reads.mjs` does. Op names and code shapes only: never an object id, a workspace, a
 * path or a value. A failed query fails the run, so an alarm that cannot see says so.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... REPORT=report.md node scripts/row-read-alarm.mjs
 *   GH_TOKEN=... GH_REPO=... REPORT=report.md node scripts/row-read-alarm.mjs --issue   opens, adds to or closes the issue
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ask, cell, count, datasetOf, locator } from "./mcp-row-reads.mjs";

export const WINDOW_MINUTES = 15;
export const BASELINE_DAYS = 7;
export const TIMES = 3;
export const EXTRA_ROWS = 20_000_000;
/** Fewer recorded points than this in the window is one odd call, not a jump. */
export const MIN_POINTS = 3;
const TOP_STATEMENTS = 3;
const OP = /^[A-Za-z0-9_.:-]+$/;
const WINDOWS_AN_HOUR = 60 / WINDOW_MINUTES;

const recent = `timestamp >= NOW() - INTERVAL '${WINDOW_MINUTES}' MINUTE AND timestamp < NOW()`;
const before = `timestamp >= NOW() - INTERVAL '${BASELINE_DAYS}' DAY AND timestamp < NOW() - INTERVAL '${WINDOW_MINUTES}' MINUTE`;

/** Every op that read enough in the window to be a jump at all. */
export function recentQuery(dataset) {
  return `SELECT blob2 AS op, SUM(double3 * _sample_interval) AS rows_read, SUM(_sample_interval) AS calls, COUNT() AS points
    FROM ${datasetOf(dataset)}
    WHERE blob1 = 'cost' AND ${recent}
    GROUP BY op HAVING rows_read >= ${EXTRA_ROWS} ORDER BY rows_read DESC LIMIT 20 FORMAT JSON`;
}

function opList(ops) {
  if (ops.length === 0 || ops.some((op) => !OP.test(op))) throw new Error("invalid op name");
  return ops.map((op) => `'${op}'`).join(", ");
}

/** Those ops, hour by hour, over the days before. */
export function baselineQuery(dataset, ops) {
  return `SELECT blob2 AS op, intDiv(toUnixTimestamp(timestamp), 3600) AS hour, SUM(double3 * _sample_interval) AS rows_read, SUM(_sample_interval) AS calls
    FROM ${datasetOf(dataset)}
    WHERE blob1 = 'cost' AND blob2 IN (${opList(ops)}) AND ${before}
    GROUP BY op, hour LIMIT 10000 FORMAT JSON`;
}

/** The statements those ops ran in the window. */
export function statementsQuery(dataset, ops) {
  return `SELECT blob2 AS op, blob3 AS shape, SUM(double2 * _sample_interval) AS rows_read
    FROM ${datasetOf(dataset)}
    WHERE blob1 = 'stmt' AND blob2 IN (${opList(ops)}) AND ${recent}
    GROUP BY op, shape ORDER BY rows_read DESC LIMIT 200 FORMAT JSON`;
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The ops that jumped, the most rows first. An op with no earlier reading is judged against none. */
export function jumps(recentRows, baselineRows) {
  return recentRows
    .map((row) => {
      const hours = baselineRows.filter((each) => each.op === row.op);
      return {
        op: row.op,
        rows: Number(row.rows_read),
        calls: Number(row.calls),
        points: Number(row.points),
        usualRows: median(hours.map((each) => Number(each.rows_read))) / WINDOWS_AN_HOUR,
        usualCalls: median(hours.map((each) => Number(each.calls))) / WINDOWS_AN_HOUR,
      };
    })
    .filter((each) => each.points >= MIN_POINTS && each.rows - each.usualRows >= EXTRA_ROWS && each.rows >= TIMES * each.usualRows)
    .sort((a, b) => b.rows - a.rows);
}

/** The alarm in words, or "" when nothing jumped. */
export function alarm({ jumped, statements, where, commit, repo }) {
  if (jumped.length === 0) return "";
  const perCall = (rows, calls) => (calls > 0 ? count(rows / calls) : "none");
  const lines = [`Rows read in the ${WINDOW_MINUTES} minutes before this check, against the same op's usual ${WINDOW_MINUTES} minutes over the last ${BASELINE_DAYS} days.`, ""];
  if (commit) lines.push(`The deploy it checked put ${repo ? `[${commit.slice(0, 8)}](https://github.com/${repo}/commit/${commit})` : commit.slice(0, 8)} live.`, "");
  for (const each of jumped) {
    lines.push(
      `### \`${cell(each.op)}\` read ${count(each.rows)} rows, usually ${count(each.usualRows)}`,
      "",
      `- Calls: ${count(each.calls)}, usually ${count(each.usualCalls)}`,
      `- Rows a call: ${perCall(each.rows, each.calls)}, usually ${perCall(each.usualRows, each.usualCalls)}`,
    );
    const own = statements.filter((row) => row.op === each.op).sort((a, b) => Number(b.rows_read) - Number(a.rows_read));
    if (own.length === 0) lines.push("- No single statement read enough rows in one call to be named.");
    for (const row of own.slice(0, TOP_STATEMENTS)) lines.push(`- ${count(row.rows_read)} rows: \`${cell(row.shape)}\`, written at ${cell(where(row.shape))}`);
    lines.push("");
  }
  return lines.join("\n");
}

export const LABEL = "row-read-alarm";
const TITLE = "A request reads far more database rows than usual";

/** Opens the alarm's issue, adds to the open one, or closes it when nothing jumped. `gh` runs the GitHub CLI and answers its output. */
export function fileIssue({ words, file, gh }) {
  const open = JSON.parse(gh(["issue", "list", "--label", LABEL, "--state", "open", "--json", "number"]))[0]?.number;
  if (words === "") {
    if (open !== undefined) gh(["issue", "close", String(open), "--comment", "Rows read are back to their usual."]);
    return open === undefined ? "nothing to say" : "closed";
  }
  if (open !== undefined) {
    gh(["issue", "comment", String(open), "--body-file", file]);
    return "added";
  }
  gh(["label", "create", LABEL, "--force", "--color", "B60205", "--description", TITLE]);
  gh(["issue", "create", "--title", TITLE, "--label", LABEL, "--assignee", "lilseyi", "--body-file", file]);
  return "opened";
}

async function main() {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, GITHUB_STEP_SUMMARY: summary, REPORT: file } = process.env;
  if (!token || !account) throw new Error("missing Cloudflare analytics credentials");
  const dataset = process.env.SQL_DATASET || "context_calls";
  const now = await ask(account, token, recentQuery(dataset));
  let words = "";
  if (now.length > 0) {
    const ops = now.map((row) => row.op);
    const [baseline, statements] = await Promise.all([
      ask(account, token, baselineQuery(dataset, ops)),
      ask(account, token, statementsQuery(dataset, ops)),
    ]);
    const { sqlStatements } = await import("./check-do-sqlite-scans.mjs");
    words = alarm({ jumped: jumps(now, baseline), statements, where: locator(sqlStatements()), commit: /^[0-9a-f]{40}$/.test(process.env.DEPLOYED_COMMIT ?? "") ? process.env.DEPLOYED_COMMIT : null, repo: process.env.GITHUB_REPOSITORY });
  }
  const said = words || `No op jumped: none read ${count(EXTRA_ROWS)} rows more than its usual and ${TIMES} times it.`;
  console.log(said);
  if (summary) appendFileSync(summary, `${said}\n`);
  if (file) writeFileSync(file, words);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--issue")) {
    const file = process.env.REPORT;
    if (!file) throw new Error("REPORT must name the report");
    console.log(fileIssue({ words: readFileSync(file, "utf8"), file, gh: (args) => execFileSync("gh", args, { encoding: "utf8" }) }));
  } else await main();
}
