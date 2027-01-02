/**
 * The counts of one tool call. The product's own counters are Analytics Engine points (`points.js`). The Premium breakdown, by hour, person, agent and model, still goes to the control plane: one
 * workspace's burst of it is combined in Cloudflare first, and one the control plane keeps nothing for is asked about
 * once an hour, not on every burst. No durable counts, retries, or alarms; the original deferred
 * requests keep the object alive through its flush.
 */
import { createTransport, WORLD_CONTROL_PLANE } from "../controlPlane/client.js";
import { sandboxGateOf } from "../labSandbox/policy.js";
import { objectByName } from "../objectPlace.js";
import { countUsage } from "./points.js";
import { clientFamily } from "../../../../packages/shared/src/usageMetrics.cjs";

/** Which of the breakdown's counts also make a workspace's total by client family. A failed call returned tokens too. */
const FAMILY_TOTALS = new Map([["mcp.request_tokens", "mcp.request_tokens"], ["mcp.response_tokens", "mcp.response_tokens"], ["mcp.calls", "mcp.calls"], ["mcp.failed_calls", "mcp.calls"]]);
const HOURLY = new Set(["mcp.request_tokens", "mcp.response_tokens", "mcp.calls", "mcp.failed_calls", "mcp.images", "note.write"]);
const METHODS = new Set(["exact", "estimated", "count"]);
const WINDOW = 8000;
const HOUR = 3600000;
/** When to ask again about a workspace nothing is kept for, so one that starts being kept is noticed within the hour. */
const ASK_AGAIN = "askAgain";

// Only the shapes built by mcp/usage.js. Other callers retain their own
// validation and caps. Project the fields before crossing the object boundary.
export function counters(hourly) {
  if (!Array.isArray(hourly) || hourly.length > 5) return null;
  const workspaceId = hourly[0]?.workspaceId;
  if (typeof workspaceId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId)) return null;
  const breakdown = [];
  for (const row of hourly) {
    if (row?.workspaceId !== workspaceId || !HOURLY.has(row.metric) || !METHODS.has(row.method)) return null;
    const { metric, userId, clientId, model, method, count } = row;
    if (!Number.isSafeInteger(count) || count < 1 || count > 16777216) return null;
    if (typeof clientId !== "string" || !clientId || clientId.length > 128) return null;
    if (userId !== undefined && (typeof userId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId))) return null;
    if (model !== undefined && (typeof model !== "string" || model.length > 128)) return null;
    breakdown.push({ workspaceId, metric, userId, clientId, model, method, count });
  }
  return { workspaceId, hourly: breakdown };
}

/** `clientName` is the grant's own, for the family alone: it is never written. */
export async function sendCounters(env, plane, events, hourly = [], clientName = null) {
  if (env?.DISABLE_GATEWAY_COUNTERS === "1") return;
  const sandboxed = Boolean(env?.[WORLD_CONTROL_PLANE]) || sandboxGateOf(env) !== null;
  if (!sandboxed) {
    // One point a workspace (a move counts both), with every number in it.
    const counts = new Map();
    const add = (workspaceId, metric, count) => {
      if (!counts.has(workspaceId)) counts.set(workspaceId, new Map());
      const own = counts.get(workspaceId);
      own.set(metric, (own.get(metric) ?? 0) + count);
    };
    for (const { workspaceId, metric, count = 1 } of events) add(workspaceId, metric, count);
    for (const { workspaceId, metric, count } of hourly) if (FAMILY_TOTALS.has(metric)) add(workspaceId, FAMILY_TOTALS.get(metric), count);
    for (const [workspaceId, own] of counts) countUsage(env, workspaceId, own, clientFamily(clientName));
  }
  if (hourly.length === 0) return;
  if (!env?.USAGE_BATCH || sandboxed || Date.now() % HOUR >= HOUR - WINDOW - 2000) return plane.reportUsage(hourly);
  const body = counters(hourly);
  if (!body) return plane.reportUsage(hourly);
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
    this.askAgain = null;
  }

  /** Whether the control plane said within the hour that it keeps no breakdown for this workspace. */
  async notKept() {
    this.askAgain ??= Number(await this.state.storage.get(ASK_AGAIN).catch(() => 0)) || 0;
    // Unreadable means ask: counts are never dropped for want of this note to ourselves. A time further off than an hour is no answer of ours (a clock moved back): ask.
    return Date.now() < this.askAgain && this.askAgain <= Date.now() + HOUR;
  }

  async fetch(request) {
    if (this.env.DISABLE_GATEWAY_COUNTERS === "1") return new Response(null, { status: 204 });
    if (request.method !== "POST" || new URL(request.url).pathname !== "/batch") return new Response(null, { status: 404 });
    const body = await request.json();
    const report = counters(body?.hourly);
    if (!report || this.state.id.name !== "usage:" + report.workspaceId) return new Response(null, { status: 400 });
    if (await this.notKept()) return new Response(null, { status: 204 });
    return new Promise((resolve) => {
      this.pending.push({ report, resolve });
      if (this.pending.length === 1) {
        this.timer = setTimeout(() => this.flush(), Math.min(WINDOW, HOUR - Date.now() % HOUR));
      }
      // At most 10 x 5 entries before combining, inside the server's limit.
      if (this.pending.length >= 10) void this.flush();
    });
  }

  async flush() {
    clearTimeout(this.timer);
    const pending = this.pending.splice(0);
    if (!pending.length) return;
    let status = 204;
    try {
      const hourly = combine(pending.flatMap(({ report }) => report.hourly), 16777216);
      const { post } = createTransport(this.env, (...args) => fetch(...args));
      const answer = await post("/gateway/usage", { hourly });
      if (answer?.kept === false) {
        this.askAgain = Date.now() + HOUR;
        await this.state.storage.put(ASK_AGAIN, this.askAgain);
      }
    } catch {
      status = 503;
    } finally {
      for (const { resolve } of pending) resolve(new Response(null, { status }));
    }
  }
}
