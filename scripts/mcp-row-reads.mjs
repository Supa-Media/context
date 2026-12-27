#!/usr/bin/env node
/**
 * Which workspace-object ops and statements read the most SQLite rows, once a day (SUPA-245). It replaces the
 * 15-minute row-read alert cron the gateway carried, which could say an object read too many rows but never which
 * statement; `scripts/check-do-sqlite-scans.mjs` stops new full scans before merge, and this report names what reads
 * most in production after it.
 *
 * It reads the dataset the workspace objects already write (`context_calls`, `apps/mcp/src/observability/callCounts.js`):
 *   - `cost` points: blob2 = op, double3 = SQLite rows read by the call.
 *   - `stmt` points: blob2 = op, blob3 = the statement's code shape (`sqlMeter.js` `statementShape`, never a value),
 *     double2 = rows it read in one call, written only for a shape over `HEAVY_ROWS`.
 * Each shape is traced back to the file, line and function that write it. Op names and code shapes only: never an
 * object id, a workspace, a path or a value. A report, never red: a failed query is a warning.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... MINUTES=1440 node scripts/mcp-row-reads.mjs
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { statementShape } from "../apps/mcp/src/observability/sqlMeter.js";

export const TOP = 10;
const DATASET = /^context_calls(_staging)?$/;

function windowOf(minutes) {
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) throw new Error("minutes must be 5 to 1440");
  return `timestamp >= NOW() - INTERVAL '${minutes}' MINUTE AND timestamp < NOW()`;
}

export function datasetOf(dataset) {
  if (!DATASET.test(dataset)) throw new Error("dataset must be context_calls or context_calls_staging");
  return dataset;
}

/** The ops whose calls read the most rows, with their call count and the most one call read. */
export function opQuery(dataset, minutes) {
  return `SELECT blob2 AS op, SUM(double3 * _sample_interval) AS rows_read, SUM(_sample_interval) AS calls, MAX(double3) AS max_call_rows
    FROM ${datasetOf(dataset)}
    WHERE blob1 = 'cost' AND ${windowOf(minutes)}
    GROUP BY op ORDER BY rows_read DESC LIMIT ${TOP} FORMAT JSON`;
}

/** The statement shapes that read the most rows, by the op that ran them. */
export function statementQuery(dataset, minutes) {
  return `SELECT blob2 AS op, blob3 AS shape, SUM(double2 * _sample_interval) AS rows_read, SUM(_sample_interval) AS takes
    FROM ${datasetOf(dataset)}
    WHERE blob1 = 'stmt' AND ${windowOf(minutes)}
    GROUP BY op, shape ORDER BY rows_read DESC LIMIT ${TOP} FORMAT JSON`;
}

/** Shape -> where the code writes it (`file:line fn()`), from the statements `check-do-sqlite-scans.mjs` finds. */
export function locator(statements) {
  const where = new Map();
  for (const s of statements) {
    const shape = statementShape(s.sql);
    const at = `${s.file}:${s.line} ${s.fn}()`;
    where.set(shape, where.has(shape) ? `${where.get(shape)}; ${at}` : at);
  }
  return (shape) => where.get(shape) ?? "not found in apps/mcp/src (built at runtime?)";
}

export const count = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return String(Math.round(v));
};
export const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/`/g, "'");

/** The Markdown report for both lists. */
export function report({ ops, statements, minutes, where }) {
  const total = ops.reduce((sum, row) => sum + (Number(row.rows_read) || 0), 0);
  const lines = [
    `### Workspace-object SQLite rows read, last ${minutes} minutes`,
    "",
    `Top ${TOP} ops (${count(total)} rows among them):`,
    "",
    "| op | rows read | calls | rows per call | most in one call |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];
  for (const row of ops) {
    const calls = Number(row.calls) || 0;
    lines.push(`| ${cell(row.op)} | ${count(row.rows_read)} | ${count(calls)} | ${calls > 0 ? count(Number(row.rows_read) / calls) : "—"} | ${count(row.max_call_rows)} |`);
  }
  if (ops.length === 0) lines.push("", "No object calls recorded in the window.");
  lines.push(
    "",
    `Top ${TOP} statements (shapes over the per-call heavy threshold):`,
    "",
    "| rows read | op | statement | written at |",
    "| ---: | --- | --- | --- |",
  );
  for (const row of statements) {
    lines.push(`| ${count(row.rows_read)} | ${cell(row.op)} | \`${cell(row.shape)}\` | ${cell(where(row.shape))} |`);
  }
  if (statements.length === 0) lines.push("", "No statement read enough rows in one call to be named.");
  return lines.join("\n");
}

export async function ask(account, token, sql) {
  const answer = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: sql,
  });
  if (!answer.ok) throw new Error(`analytics query failed (${answer.status})`);
  const { data } = await answer.json();
  return Array.isArray(data) ? data : [];
}

async function main() {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, GITHUB_STEP_SUMMARY: summary } = process.env;
  if (!token || !account) throw new Error("missing Cloudflare analytics credentials");
  const minutes = Number(process.env.MINUTES || 1440);
  const dataset = process.env.SQL_DATASET || "context_calls";
  const [ops, statements] = await Promise.all([
    ask(account, token, opQuery(dataset, minutes)),
    ask(account, token, statementQuery(dataset, minutes)),
  ]);
  const { sqlStatements } = await import("./check-do-sqlite-scans.mjs");
  const out = report({ ops, statements, minutes, where: locator(sqlStatements()) });
  console.log(out);
  if (summary) appendFileSync(summary, `${out}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await main();
  } catch (error) {
    console.log(`::warning::Could not summarise workspace-object row reads: ${String(error?.message ?? error).slice(0, 120)}`);
  }
}
