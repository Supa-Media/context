#!/usr/bin/env node
/**
 * SUPA-499: fetch counted numeric telemetry for the project-cost reconciliation from Cloudflare Workers
 * Observability, keeping only numbers, ids and enum labels (never a prompt, answer or conversation line).
 *
 * Two events are read:
 *  - `answer_use` on `context-bot-runner`, counted: true, cloud box answers;
 *  - `login_out` on `context-mcp`, outcome: counted, computer gateway answers.
 *
 * Read-only. Needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the environment (a box may inject the token as a
 * placeholder value). Time windows are the requested Eastern days; each UTC day starts at 05:00Z in winter.
 *
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     node scripts/project-cost-telemetry.mjs --days 2026-12-27,2026-12-28 --until 2026-12-30T05:48:45Z --out numeric.json
 */
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PAGE = 1000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** [fromMs, toMs) windows for Eastern days; `until` closes the last day early. */
export function windowsForDays(days, untilMs) {
  const out = [];
  for (let i = 0; i < days.length; i += 1) {
    const start = Date.parse(`${days[i]}T05:00:00Z`);
    if (!Number.isFinite(start)) throw new Error(`bad day ${days[i]}`);
    const next = i + 1 < days.length ? Date.parse(`${days[i + 1]}T05:00:00Z`) : untilMs;
    out.push({ from: start, to: Math.min(next, untilMs) });
  }
  return out;
}

/** Keep only the numeric fields this reconciliation uses. */
export function slimEvent(service, event, e) {
  const s = e?.source ?? {};
  const common = {
    timestamp: e?.timestamp,
    requestId: e?.$metadata?.requestId ?? null,
    service,
    event,
    bot: typeof s.bot === "string" ? s.bot : null,
    part: s.part === "helper" || s.part === "turn" ? s.part : null,
    projects: typeof s.projects === "number" ? s.projects : null,
  };
  const tokens = {
    fresh: Number.isSafeInteger(s.fresh) ? s.fresh : 0,
    cacheWrite: Number.isSafeInteger(s.cacheWrite) ? s.cacheWrite : 0,
    cacheRead: Number.isSafeInteger(s.cacheRead) ? s.cacheRead : 0,
    output: Number.isSafeInteger(s.output) ? s.output : 0,
  };
  const usd = typeof s.usd === "number" && Number.isFinite(s.usd) ? s.usd : null;
  if (event === "answer_use") return { ...common, ...tokens, usd, billed: s.billed === true, counted: s.counted === true, model: typeof s.model === "string" ? s.model : null, host: typeof s.host === "string" ? s.host : null };
  return {
    ...common, ...tokens, usd, billed: s.billed === true,
    kind: typeof s.kind === "string" ? s.kind : null,
    outcome: typeof s.outcome === "string" ? s.outcome : null,
    model: typeof s.model === "string" ? s.model : null,
    host: typeof s.host === "string" ? s.host : null,
    modelCheck: typeof s.modelCheck === "string" ? s.modelCheck : null,
    status: typeof s.status === "number" ? s.status : null,
  };
}

async function query({ account, token, service, event, from, to, extra }) {
  const body = {
    queryId: "project-cost-telemetry",
    view: "events",
    limit: PAGE,
    timeframe: { from, to },
    parameters: {
      datasets: ["cloudflare-workers"],
      filters: [
        { key: "event", operation: "eq", type: "string", value: event },
        { key: "$metadata.service", operation: "eq", type: "string", value: service },
        ...extra,
      ],
    },
  };
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const answer = await response.json().catch(() => ({}));
      if (response.ok && answer.success) return answer.result?.events?.events ?? [];
      lastError = new Error(`HTTP ${response.status} ${JSON.stringify(answer.errors ?? [])}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(500 * (attempt + 1));
  }
  throw lastError;
}

/** Fetch a window, splitting it in time when a full page comes back (the API caps one page at 1,000 events). */
async function fetchSlices({ account, token, service, event, from, to, extra, onEvent }) {
  const events = await query({ account, token, service, event, from, to, extra });
  if (events.length < PAGE || to - from <= 1000) {
    for (const e of events) onEvent(slimEvent(service, event, e));
    return;
  }
  const mid = Math.floor((from + to) / 2);
  await fetchSlices({ account, token, service, event, from, to: mid, extra, onEvent });
  await fetchSlices({ account, token, service, event, from: mid, to, extra, onEvent });
}

export async function fetchTelemetry({ account, token, windows, now = Date.now() }) {
  const kept = new Map();
  const onEvent = (e) => {
    const key = `${e.event}:${e.requestId ?? `no-id-${kept.size}`}`;
    if (!kept.has(key)) kept.set(key, e);
  };
  for (const { from, to } of windows) {
    if (!(to > from)) continue;
    await fetchSlices({ account, token, service: "context-bot-runner", event: "answer_use", from, to, extra: [{ key: "counted", operation: "eq", type: "boolean", value: true }], onEvent });
    await fetchSlices({ account, token, service: "context-mcp", event: "login_out", from, to, extra: [{ key: "outcome", operation: "eq", type: "string", value: "counted" }], onEvent });
  }
  const events = [...kept.values()].sort((a, b) => a.timestamp - b.timestamp || String(a.requestId).localeCompare(String(b.requestId)));
  return {
    fetchedAt: new Date(now).toISOString(),
    windows: windows.map(({ from, to }) => ({ from: new Date(from).toISOString(), to: new Date(to).toISOString() })),
    events,
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith("--")) throw new Error(`unexpected argument ${argv[i]}`);
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`${argv[i]} needs a value`);
    args[argv[i].slice(2)] = value;
    i += 1;
  }
  if (!args.days || !args.until || !args.out) throw new Error("usage: project-cost-telemetry.mjs --days YYYY-MM-DD[,YYYY-MM-DD] --until <ISO> --out <numeric.json>");
  return args;
}

export async function runCli(argv, env = process.env, { stderr = console.error } = {}) {
  let args;
  try { args = parseArgs(argv); } catch (error) { stderr(error.message); return 2; }
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) { stderr("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required"); return 2; }
  const untilMs = Date.parse(args.until);
  if (!Number.isFinite(untilMs)) { stderr("--until must be an ISO time"); return 2; }
  const windows = windowsForDays(args.days.split(","), untilMs);
  const snapshot = await fetchTelemetry({ account, token, windows, now: untilMs });
  writeFileSync(args.out, JSON.stringify(snapshot, null, 1));
  stderr(`wrote ${snapshot.events.length} counted events to ${args.out}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
