#!/usr/bin/env node
/**
 * How long production's gateway took to work out the Areas page's metrics (`POST /files/metrics`) over one stretch of
 * time, and how many answers came after the app had stopped waiting (`METRICS_TIMEOUT_MS`, 8 seconds). It reads the
 * `metric_readings` lines the gateway logs (`apps/mcp/src/live/metricsRoute.js`) and prints counts and milliseconds
 * only: the run page of this public repository is read by anyone, so no workspace, metric or value is ever printed.
 * A read cut off when the app hung up, or out of memory, logs no answer: those are counted as unfinished, and for each
 * start it prints how far it got (`metric_readings_step`) and how Cloudflare says that request, and the gateway's
 * others in those two minutes, ended. Read-only.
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

/** The most reads followed up one by one: the unfinished, then the slowest. */
const FOLLOWED = 10;

/** The reads to follow, `[{ at, id }]`, given each request's start and `took`, its milliseconds by request id. */
export function toFollow(requests, took) {
  const slow = ({ id }) => took.get(id) ?? Infinity;
  return [...requests].sort((a, b) => (slow(a) === slow(b) ? b.at - a.at : slow(b) > slow(a) ? 1 : -1)).slice(0, FOLLOWED);
}
const AROUND = 2 * 60_000;
/** The step names `metricsRoute.js` logs; any other word is dropped unread. */
export const STEPS = Object.freeze(["session", "props", "inputs", "found", "room", "sheet", "worked"]);
/** How Cloudflare names a request's end. */
const OUTCOMES = Object.freeze(["ok", "success", "exception", "scriptThrewException", "exceededCpu", "exceededMemory", "exceededResources", "exceededWallTime", "canceled", "clientDisconnected", "responseStreamDisconnected", "internalError", "loadShed", "unknown"]);
/** Cloudflare's own words for a request it stopped, looked for in a line's message and printed as the name beside them. */
const STOPPED = Object.freeze([[/exceeded (its )?memory limit/i, "memory limit"], [/exceeded (its )?cpu/i, "CPU limit"], [/exceeded resource limits/i, "resource limits"], [/waitUntil\(\) tasks did not complete/i, "work behind the answer was cut off"], [/client disconnected/i, "client disconnected"], [/internal error/i, "internal error"], [/reset because its code was updated/i, "object reset by a deploy"]]);

/** One of a read's own lines as `{ at, step, ms, n, chars, outcome, cpu, wall, stopped }`: numbers and the words above. */
export function followedOf(event) {
  let source = event?.source;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      source = { message: source };
    }
  }
  const workers = event?.$workers ?? {};
  const said = [source?.message, source?.error, event?.$metadata?.message, event?.$metadata?.error].filter((text) => typeof text === "string").join(" ");
  return {
    at: count(event?.timestamp),
    step: source?.event === "metric_readings_step" && STEPS.includes(source.step) ? source.step : null,
    ms: count(source?.ms),
    n: count(source?.n),
    chars: count(source?.chars),
    outcome: OUTCOMES.includes(workers.outcome) ? workers.outcome : null,
    cpu: count(workers.cpuTimeMs),
    wall: count(workers.wallTimeMs),
    stopped: STOPPED.find(([words]) => words.test(said))?.[1] ?? null,
  };
}

/** A read's lines in one line of text: its steps in order, then how it ended. */
export function followedText(lines) {
  const found = [...lines].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const steps = found.filter((line) => line.step !== null).map((line) => `${line.step}${line.n === null ? "" : ` ${line.n}`}${line.chars === null ? "" : ` (${line.chars} chars)`} at ${line.ms ?? "?"} ms`);
  const last = (key) => found.map((line) => line[key]).filter((value) => value !== null).at(-1) ?? "not said";
  return `${found.length} lines; steps: ${steps.join(", ") || "none"}; ended: ${last("outcome")}; stopped by: ${last("stopped")}; CPU ${last("cpu")} ms; wall ${last("wall")} ms`;
}

/** How the gateway's requests ended between two times, as `{ status: requests }`, or null where Cloudflare will not say. */
export async function endings({ from, to, accountId, token, fetchImpl = fetch }) {
  const response = await fetchImpl("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      query: "query ($account: string!, $from: Time!, $to: Time!) { viewer { accounts(filter: { accountTag: $account }) { workersInvocationsAdaptive(limit: 1000, filter: { scriptName: \"context-mcp\", datetime_geq: $from, datetime_leq: $to }) { sum { requests } dimensions { status } } } } }",
      variables: { account: accountId, from: new Date(from).toISOString(), to: new Date(to).toISOString() },
    }),
  });
  const data = await response.json().catch(() => null);
  const groups = data?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!response.ok || !Array.isArray(groups)) return null;
  const ends = {};
  for (const { dimensions, sum } of groups) {
    const status = OUTCOMES.includes(dimensions?.status) ? dimensions.status : "other";
    ends[status] = (ends[status] ?? 0) + (count(sum?.requests) ?? 0);
  }
  return ends;
}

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
  const took = new Map();
  const { lines, whole } = await readLines({
    ...keys,
    event: "metric_readings",
    read: (event) => {
      const line = metricLineOf(event);
      if (line !== null) took.set(event.$metadata?.requestId, line.ms);
      return line;
    },
  });
  const requests = [];
  const starts = await readLines({
    ...keys,
    event: "metric_readings_started",
    read: (event) => {
      const at = startOf(event);
      if (at !== null) requests.push({ at, id: event.$metadata?.requestId });
      return at;
    },
  });
  const ends = await Promise.all(toFollow(requests, took).map(async ({ at, id }) => {
    const near = { ...keys, from: at - AROUND, to: Math.min(Date.now(), at + AROUND) };
    const [own, all] = await Promise.all([id ? readLines({ ...near, key: "$metadata.requestId", event: id, read: followedOf }) : { lines: [] }, endings({ ...near, from: at - 1_000, token: env.CLOUDFLARE_ANALYTICS_TOKEN || keys.token })]);
    const around = all === null ? "not said" : Object.entries(all).map(([status, n]) => `${status} ${n}`).join(", ") || "none";
    return `- ${new Date(at).toISOString().slice(11, 19)}, ${took.has(id) ? `took ${took.get(id)} ms` : "never finished"}: ${followedText(own.lines)}. The gateway's requests in the next two minutes: ${around}.`;
  }));
  const out = `### The Areas page's metrics at the gateway${whole && starts.whole ? "" : " (cut short: too many lines)"}\n\n${metricTable(lines, stretch)}\n\nStarted: ${starts.lines.length}. Started and never finished: ${unfinished(starts.lines, lines)}.\n\n${ends.join("\n")}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`metric-read-timings: ${error.message}`);
    process.exitCode = 1;
  });
}
