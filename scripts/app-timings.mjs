#!/usr/bin/env node
/**
 * How long people waited in the app over the last hours, slowest first: each page, loading state, save, send, search
 * and other call to a server, measured in the app (docs/decisions/observability/app-timings.md). Beside it, how long
 * the gateway itself took over the same calls, so a wait can be told apart: the server, or the way there.
 *
 * It prints fixed names and numbers only: these logs are public. Read-only.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... HOURS=24 node scripts/app-timings.mjs
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DATASETS = { production: "context_calls", staging: "context_calls_staging", preview: "context_calls_preview" };
const NAME = /^[A-Za-z0-9/:_ -]{1,96}$/;
const NUMBERS = `SUM(_sample_interval) AS n, quantileWeighted(0.5)(double2, _sample_interval) AS p50, quantileWeighted(0.95)(double2, _sample_interval) AS p95,
    MAX(double2) AS most, SUM(if(double2 > 1000, _sample_interval, 0)) AS slow`;

export function windowOf(hours) {
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new Error("HOURS must be 1 to 168");
  return `timestamp > NOW() - INTERVAL '${hours}' HOUR`;
}

function datasetOf(environment) {
  if (!Object.hasOwn(DATASETS, environment)) throw new Error("ENVIRONMENT must be production, staging or preview");
  return DATASETS[environment];
}

/** What people waited for, by name, how it ended and where: a phone and a computer are never added together. */
export const waitedQuery = (hours, environment = "production") =>
  `SELECT blob2 AS kind, blob3 AS name, blob4 AS ended, blob5 AS platform, ${NUMBERS}, quantileWeighted(0.95)(double3, _sample_interval) AS gap FROM ${datasetOf(environment)} WHERE blob1 = 'app' AND ${windowOf(hours)} GROUP BY kind, name, ended, platform ORDER BY p95 DESC LIMIT 1000 FORMAT JSON`;

/** The same calls as the gateway timed them, from a browser. */
export const servedQuery = (hours, environment = "production") =>
  `SELECT blob5 AS name, blob4 AS ended, ${NUMBERS} FROM ${datasetOf(environment)} WHERE blob1 = 'in' AND blob3 = 'browser' AND blob5 != '' AND ${windowOf(hours)} GROUP BY name, ended ORDER BY p95 DESC LIMIT 100 FORMAT JSON`;

const whole = (value) => (Number.isFinite(Number(value)) ? String(Math.round(Number(value))) : "-");
const plain = (value) => (typeof value === "string" && NAME.test(value) ? value : "other");
const numbers = (row) => [row.n, row.p50, row.p95, row.most, row.slow].map(whole).join(" | ");

const WHERE = { web: "computer browser", "web-phone": "phone browser", desktop: "desktop app", ios: "iPhone app", android: "Android app" };
const where = (platform) => (Object.hasOwn(WHERE, platform) ? WHERE[platform] : "other");

const TITLES = [
  ["Pages", ["launch", "open"]],
  ["Loading states after a press", ["wait"]],
  ["Saves, sends, searches and other calls", ["call"]],
  ["Control plane calls", ["convex"]],
];

export function report({ waited, served, hours }) {
  const out = [`### How long people waited, last ${hours} h`, ""];
  if (waited.length === 0) out.push("Nothing was logged.", "");
  for (const [title, kinds] of TITLES) {
    const rows = waited.filter((row) => kinds.includes(row.kind));
    if (rows.length === 0) continue;
    const page = kinds.includes("open");
    out.push(`#### ${title}`, "", `| what | where | ended | times | p50 ms | p95 ms | slowest ms | over 1 s |${page ? " parts apart p95 ms |" : ""}`, `| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |${page ? " ---: |" : ""}`);
    const app = page && rows.some(({ platform }) => platform === "ios" || platform === "android");
    for (const row of rows) out.push(`| ${row.kind === "launch" ? "first load " : ""}${plain(row.name)} | ${where(row.platform)} | ${plain(row.ended)} | ${numbers(row)} |${page ? ` ${whole(row.gap)} |` : ""}`);
    if (app) out.push("", "In the iPhone and Android apps, a page that waits without one of the shared loading states reads as drawn at once.");
    out.push("");
  }
  if (served.length > 0) {
    out.push("#### The gateway's own time on the app's calls", "", "| call | status | times | p50 ms | p95 ms | slowest ms | over 1 s |", "| --- | --- | ---: | ---: | ---: | ---: | ---: |");
    for (const row of served) out.push(`| ${plain(row.name)} | ${plain(row.ended)} | ${numbers(row)} |`);
  }
  return out.join("\n");
}

async function main(env) {
  const hours = Number(env.HOURS || 24);
  const environment = env.ENVIRONMENT || "production";
  const ask = async (sql) => {
    const answer = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`, { method: "POST", headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, body: sql });
    if (!answer.ok) throw new Error(`the analytics query was refused (${answer.status})`);
    return (await answer.json()).data ?? [];
  };
  const [waited, served] = await Promise.all([ask(waitedQuery(hours, environment)), ask(servedQuery(hours, environment))]);
  const out = `${report({ waited, served, hours })}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`app-timings: ${error.message}`);
    process.exitCode = 1;
  });
}
