#!/usr/bin/env node
/**
 * What the busiest workspace object was doing over one stretch of time (SUPA-292), beside what its readers waited
 * (`scripts/mail-read-timings.mjs`, the same stretch): one object answers one thing at a time, so a mail read that takes
 * milliseconds waits for whatever else is running. It reads the points the objects already write (`context_calls`,
 * `apps/mcp/src/observability/callCounts.js`): `cost` for each call's op, milliseconds and rows, and `in` for the
 * gateway's requests by route.
 *
 * It prints op names, route names and numbers only: these logs are public, so the object is "the busiest one" and is
 * never named. Milliseconds are from a call's start to its end, waiting included, and calls that overlap share the rows
 * read, so a row total is a ceiling for one op and right for the object. Read-only.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... FROM=2026-12-23T03:30:00Z MINUTES=60 node scripts/object-load.mjs
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { stepOf, windowOf } from "./mail-read-timings.mjs";

export const TOP = 15;
const OBJECT = /^[0-9a-f]{64}$/;
const NAME = /^[a-z0-9][a-z0-9._/-]{0,63}$/i;

const time = (ms) => `toDateTime('${new Date(ms).toISOString().slice(0, 19).replace("T", " ")}')`;
const within = ({ from, to }) => `timestamp >= ${time(from)} AND timestamp < ${time(to)}`;
const COSTS = `SUM(_sample_interval) AS calls, SUM(double3 * _sample_interval) AS rows_read, SUM(double4 * _sample_interval) AS rows_written,
    SUM(double2 * _sample_interval) AS total_ms, quantileWeighted(0.95)(double2, _sample_interval) AS p95_ms, SUM(if(double2 > 1000, _sample_interval, 0)) AS slow`;

/** The object that answered most calls in the stretch. */
export const busiestQuery = (stretch) => `SELECT index1 AS object, SUM(_sample_interval) AS calls FROM context_calls WHERE blob1 = 'cost' AND ${within(stretch)} GROUP BY object ORDER BY calls DESC LIMIT 1 FORMAT JSON`;

/** What it did, by step or by op and caller. */
export function costQuery(stretch, object, by, minutes = 10) {
  stepOf(minutes);
  if (!OBJECT.test(object)) throw new Error("not an object's id");
  const [columns, group, order] =
    by === "step" ? [`toStartOfInterval(timestamp, INTERVAL '${minutes}' MINUTE) AS step`, "step", "step"] : ["blob2 AS op, blob3 AS caller", "op, caller", by === "rows" ? "rows_read DESC" : "total_ms DESC"];
  return `SELECT ${columns}, ${COSTS} FROM context_calls WHERE blob1 = 'cost' AND index1 = '${object}' AND ${within(stretch)} GROUP BY ${group} ORDER BY ${order} LIMIT ${by === "step" ? 360 : TOP} FORMAT JSON`;
}

/** The gateway's requests in the stretch, by route and the client's kind. */
export const routeQuery = (stretch) =>
  `SELECT blob2 AS route, blob3 AS client, SUM(_sample_interval) AS calls, quantileWeighted(0.95)(double2, _sample_interval) AS p95_ms FROM context_calls WHERE blob1 = 'in' AND ${within(stretch)} GROUP BY route, client ORDER BY calls DESC LIMIT ${TOP} FORMAT JSON`;

// Aggregate signed-in Data API work across objects, including denied
// attempts. Only the fixed labels written by workspaceStore/sdkBudget.js.
export const sdkQuery = stretch =>
  `SELECT blob5 AS app, blob6 AS action, blob3 AS surface,
    SUM(_sample_interval) AS calls, SUM(if(blob4 = 'denied', _sample_interval, 0)) AS denied,
    SUM(double2 * _sample_interval) AS rows_read, SUM(double3 * _sample_interval) AS rows_written,
    SUM(double6 * _sample_interval) AS repeated, MAX(double5) AS max_runs
   FROM context_calls WHERE blob1 = 'sdk' AND ${within(stretch)}
   GROUP BY app, action, surface ORDER BY rows_written DESC, rows_read DESC LIMIT 100 FORMAT JSON`;

const whole = (value) => (Number.isFinite(Number(value)) ? String(Math.round(Number(value))) : "-");
const name = (value) => (typeof value === "string" && NAME.test(value) ? value : "other");
const clock = (value) => /\d\d:\d\d/.exec(String(value))?.[0] ?? "-";

export function report({ steps, byTime, byRows, routes, sdk = [] }) {
  const costs = (row) => [row.calls, row.rows_read, row.rows_written, row.total_ms, row.p95_ms, row.slow].map(whole).join(" | ");
  const head = (first) => [`| ${first} | calls | rows read | rows written | total ms | p95 ms | over 1 s |`, `| ${first.replace(/[^|]+/g, " --- ")} | ---: | ---: | ---: | ---: | ---: | ---: |`];
  const ops = (rows) => rows.map((row) => `| ${name(row.op)} | ${name(row.caller)} | ${costs(row)} |`);
  return [
    "### What the busiest workspace object was doing",
    "",
    ...head("from (UTC)"),
    ...steps.map((row) => `| ${clock(row.step)} | ${costs(row)} |`),
    "",
    "By time, waiting included:",
    "",
    ...head("op | caller"),
    ...ops(byTime),
    "",
    "By rows read:",
    "",
    ...head("op | caller"),
    ...ops(byRows),
    "",
    "### SDK work across workspaces",
    "",
    "| app | operation | surface | attempts | denied | rows read | rows written | repeat pages | max runs of one statement |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...sdk.map(r => `| ${[r.app, r.action, r.surface].map(name).join(" | ")} | ${[r.calls, r.denied, r.rows_read, r.rows_written, r.repeated, r.max_runs].map(whole).join(" | ")} |`),
    "",
    "### The gateway's requests, every workspace",
    "",
    "| route | client | calls | p95 ms |",
    "| --- | --- | ---: | ---: |",
    ...routes.map((row) => `| ${name(row.route)} | ${name(row.client)} | ${whole(row.calls)} | ${whole(row.p95_ms)} |`),
  ].join("\n");
}

async function main(env) {
  const stretch = windowOf(env.FROM, Number(env.MINUTES));
  const ask = async (sql) => {
    const answer = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`, { method: "POST", headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, body: sql });
    // What Cloudflare answers may quote the query, which names the object: only the status is said.
    if (!answer.ok) throw new Error(`the analytics query was refused (${answer.status})`);
    return (await answer.json()).data ?? [];
  };
  const object = (await ask(busiestQuery(stretch)))[0]?.object;
  if (object === undefined) throw new Error("no object calls were recorded in that time");
  const [steps, byTime, byRows, routes, sdk] = await Promise.all([...["step", "time", "rows"].map((by) => ask(costQuery(stretch, object, by, Number(env.STEP || 10)))), ask(routeQuery(stretch)), ask(sdkQuery(stretch))]);
  const out = `${report({ steps, byTime, byRows, routes, sdk })}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`object-load: ${error.message}`);
    process.exitCode = 1;
  });
}
