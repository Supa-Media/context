#!/usr/bin/env node
/**
 * How long production's gateway took to work out the Areas page's metrics (`POST /files/metrics`) over one stretch of
 * time, and how many answers came after the app had stopped waiting (`METRICS_TIMEOUT_MS`, 8 seconds). It reads the
 * `metric_readings` lines the gateway logs (`apps/mcp/src/live/metricsRoute.js`) and prints counts and milliseconds
 * only: the run page of this public repository is read by anyone, so no workspace, metric or value is ever printed.
 * A read cut off when the app hung up, or out of memory, logs that it started and nothing more: those are counted as
 * unfinished. Read-only.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... FROM=2026-12-24T03:30:00Z MINUTES=60 node scripts/metric-read-timings.mjs
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readLines, windowOf } from "./mail-read-timings.mjs";

/** How long the app waits for the answer (`gatewayReadings.ts` `METRICS_TIMEOUT_MS`; the test holds the two together). */
export const APP_WAITS_MS = 8_000;
const HALF_HOUR = 30 * 60_000;

const count = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** One log line as `{ at, ms, status, asked }`, numbers only, or null where it is not a metrics read's. */
export function metricLineOf(event) {
  let source = event?.source;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      return null;
    }
  }
  const at = count(event?.timestamp);
  const ms = count(source?.ms);
  const status = count(source?.status);
  if (source?.event !== "metric_readings" || at === null || ms === null || status === null) return null;
  return { at, ms, status, asked: count(source.asked) };
}

/** One `metric_readings_started` line as its time, or null. */
export function startOf(event) {
  let source = event?.source;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      return null;
    }
  }
  return source?.event === "metric_readings_started" ? count(event?.timestamp) : null;
}

/** How many reads started and never finished. One still running as the stretch ends counts too. */
export const unfinished = (starts, lines) => Math.max(0, starts.length - lines.length);

const share = (sorted, part) => (sorted.length === 0 ? "-" : sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)]);

function row(name, lines) {
  const times = lines.map((line) => line.ms).sort((a, b) => a - b);
  const late = times.filter((ms) => ms > APP_WAITS_MS).length;
  const refused = lines.filter((line) => line.status !== 200).length;
  return `| ${name} | ${times.length} | ${share(times, 0.5)} | ${share(times, 0.95)} | ${share(times, 1)} | ${late} | ${refused} |`;
}

/** The lines as a table: each half hour with a read, the whole stretch, then by how many metrics were asked for. */
export function metricTable(lines, { from, to }) {
  const rows = [];
  for (let start = from; start < to; start += HALF_HOUR) {
    const some = lines.filter((line) => line.at >= start && line.at < start + HALF_HOUR);
    if (some.length > 0) rows.push(row(new Date(start).toISOString().slice(11, 16), some));
  }
  rows.push(row("all", lines));
  for (const [name, low, high] of [["1 to 10 metrics", 1, 10], ["11 to 25 metrics", 11, 25], ["26 to 40 metrics", 26, 40]]) {
    const some = lines.filter((line) => line.asked !== null && line.asked >= low && line.asked <= high);
    if (some.length > 0) rows.push(row(name, some));
  }
  return ["| from (UTC) | reads | p50 ms | p95 ms | slowest ms | over 8 s | not served |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |", ...rows].join("\n");
}

async function main(env) {
  const stretch = windowOf(env.FROM, Number(env.MINUTES));
  const keys = { ...stretch, accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN };
  const { lines, whole } = await readLines({ ...keys, event: "metric_readings", read: metricLineOf });
  const starts = await readLines({ ...keys, event: "metric_readings_started", read: startOf });
  const out = `### The Areas page's metrics at the gateway${whole && starts.whole ? "" : " (cut short: too many lines)"}\n\n${metricTable(lines, stretch)}\n\nStarted: ${starts.lines.length}. Started and never finished: ${unfinished(starts.lines, lines)}.\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`metric-read-timings: ${error.message}`);
    process.exitCode = 1;
  });
}
