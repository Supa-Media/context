/**
 * Combine one workspace's burst of MCP counters in Cloudflare before sending
 * totals to the existing dashboard. No durable rows, retries, or alarms.
 * The original deferred requests keep the object alive through its flush.
 */
import { createTransport, WORLD_CONTROL_PLANE } from "../controlPlane/client.js";
import { sandboxGateOf } from "../labSandbox/policy.js";
import { objectByName } from "../objectPlace.js";
import { SearchBatch } from "./searchBatch.js";

const DAILY = new Set(["mcp.tool_call", "mcp.session", "search.query", "note.write"]);
const HOURLY = new Set(["mcp.request_tokens", "mcp.response_tokens", "mcp.calls", "mcp.failed_calls", "mcp.images", "note.write"]);
const METHODS = new Set(["exact", "estimated", "count"]);
const WINDOW = 8000;
const HOUR = 3600000;

// Only the shapes built by mcp/usage.js. Other callers retain their own
// validation and caps. Project the fields before crossing the object boundary.
export function counters(events, hourly = []) {
  if (!Array.isArray(events) || !Array.isArray(hourly) || events.length > 5 || hourly.length > 5) return null;
  const workspaceId = (events[0] ?? hourly[0])?.workspaceId;
  if (typeof workspaceId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId)) return null;
  const daily = [];
  const breakdown = [];
  for (const row of events) {
    if (row?.workspaceId !== workspaceId || !DAILY.has(row.metric) || (row.count ?? 1) !== 1) return null;
    daily.push({ workspaceId, metric: row.metric, count: 1 });
  }
  for (const row of hourly) {
    if (row?.workspaceId !== workspaceId || !HOURLY.has(row.metric) || !METHODS.has(row.method)) return null;
    const { metric, userId, clientId, model, method, count } = row;
    if (!Number.isSafeInteger(count) || count < 1 || count > 16777216) return null;
    if (typeof clientId !== "string" || !clientId || clientId.length > 128) return null;
    if (userId !== undefined && (typeof userId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId))) return null;
    if (model !== undefined && (typeof model !== "string" || model.length > 128)) return null;
    breakdown.push({ workspaceId, metric, userId, clientId, model, method, count });
  }
  return { workspaceId, events: daily, hourly: breakdown };
}

export async function sendCounters(env, plane, events, hourly = []) {
  if (env?.DISABLE_GATEWAY_COUNTERS === "1") return;
  if (!env?.USAGE_BATCH || env[WORLD_CONTROL_PLANE] || sandboxGateOf(env) !== null ||
      Date.now() % HOUR >= HOUR - WINDOW - 2000) return plane.reportUsage(events, hourly);
  const body = counters(events, hourly);
  if (!body) return plane.reportUsage(events, hourly);
  const stub = objectByName(env.USAGE_BATCH, "usage:" + body.workspaceId);
  // Do not retry an ambiguous failure: the counters may already have landed.
  const response = await stub.fetch("https://usage.invalid/batch", { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new Error("Usage aggregation unavailable");
}

function combine(rows, cap) {
  const byKey = new Map();
  const totals = [];
  for (const { count, ...dimensions } of rows) {
    const key = JSON.stringify(dimensions);
    const prior = byKey.get(key);
    if (prior && prior.count + count <= cap) prior.count += count;
    else {
      const row = { ...dimensions, count };
      totals.push(row);
      byKey.set(key, row);
    }
  }
  return totals;
}

export class UsageBatch {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.pending = [];
    this.search = new SearchBatch(state, env);
  }

  async fetch(request) {
    if (this.env.DISABLE_GATEWAY_COUNTERS === "1") return new Response(null, { status: 204 });
    if (request.method === "POST" && new URL(request.url).pathname === "/search") return this.search.enqueue(request);
    if (request.method !== "POST" || new URL(request.url).pathname !== "/batch") return new Response(null, { status: 404 });
    const body = await request.json();
    const report = counters(body?.events, body?.hourly);
    if (!report || this.state.id.name !== "usage:" + report.workspaceId) return new Response(null, { status: 400 });
    return new Promise((resolve) => {
      this.pending.push({ report, resolve });
      if (this.pending.length === 1) {
        this.timer = setTimeout(() => this.flush(), Math.min(WINDOW, HOUR - Date.now() % HOUR));
      }
      // At most 10 x 5 entries per array before combining, inside both server limits.
      if (this.pending.length >= 10) void this.flush();
    });
  }

  async flush() {
    clearTimeout(this.timer);
    const pending = this.pending.splice(0);
    if (!pending.length) return;
    let status = 204;
    try {
      const events = combine(pending.flatMap(({ report }) => report.events), 1000);
      const hourly = combine(pending.flatMap(({ report }) => report.hourly), 16777216);
      const { post } = createTransport(this.env, (...args) => fetch(...args));
      await post("/gateway/usage", { events, ...(hourly.length ? { hourly } : {}) });
    } catch {
      status = 503;
    } finally {
      for (const { resolve } of pending) resolve(new Response(null, { status }));
    }
  }
}
