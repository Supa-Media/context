// Timing-only searches can share a dashboard write. A counted search must
// arrive before its next search or open, possibly from a different workspace.
import { createTransport, WORLD_CONTROL_PLANE } from "../controlPlane/client.js";
import { sandboxGateOf } from "../labSandbox/policy.js";
import { objectByName } from "../objectPlace.js";

const answers = new Set(["fast", "index", "scan", "none", "failed"]);
const refreshes = new Set(["none", "listed", "rechecked", "found", "failed"]);
const count = n => Number.isSafeInteger(n) && n >= 0;

// Project before the object boundary and again before the dashboard.
function unpaired(row) {
  if (!row || row.actor !== undefined || row.who !== undefined || row.hits !== undefined ||
      !answers.has(row.answeredBy) || typeof row.found !== "boolean" || !Number.isFinite(row.ms) ||
      typeof row.workspaceId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.workspaceId)) return null;
  const { workspaceId, answeredBy, found, ms, refresh, refreshWork } = row;
  const timing = { workspaceId, answeredBy, found, ms, surface: row.surface === "app" ? "app" : "ai" };
  if (refreshes.has(refresh)) timing.refresh = refresh;
  if (refreshWork) {
    const { touched, removed, pending, truncated, pages, objects } = refreshWork;
    if ([touched, removed, pending].every(count) && typeof truncated === "boolean") {
      timing.refreshWork = { touched, removed, pending, truncated,
        ...(count(pages) ? { pages } : {}), ...(count(objects) ? { objects } : {}) };
    }
  }
  return timing;
}

export async function sendTiming(env, plane, fields) {
  if (env?.DISABLE_GATEWAY_COUNTERS === "1") return;
  const row = unpaired(fields);
  if (!row || !env?.USAGE_BATCH || env[WORLD_CONTROL_PLANE] || sandboxGateOf(env) !== null) {
    return plane.reportSearchTiming(fields);
  }
  const stub = objectByName(env.USAGE_BATCH, "usage:" + row.workspaceId);
  const response = await stub.fetch("https://usage.invalid/search", { method: "POST", body: JSON.stringify(row) });
  if (!response.ok) throw new Error("Search timing unavailable");
}

// Same object as the workspace counters, independent timer and size limit.
// No storage, alarms or retries. The deferred requests keep the burst alive.
export class SearchBatch {
  pending = [];

  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async enqueue(request) {
    const row = unpaired(await request.json());
    if (!row || this.state.id.name !== "usage:" + row.workspaceId) return new Response(null, { status: 400 });
    return new Promise(resolve => {
      this.pending.push({ row, resolve });
      if (this.pending.length === 1) this.timer = setTimeout(() => this.flush(), 8000);
      if (this.pending.length >= 10) void this.flush();
    });
  }

  async flush() {
    clearTimeout(this.timer);
    const burst = this.pending.splice(0);
    if (!burst.length) return;
    let status = 204;
    try {
      const [first, ...rest] = burst;
      const more = rest.map(({ row }) => {
        const timing = { ...row };
        delete timing.workspaceId;
        return timing;
      });
      const { post } = createTransport(this.env, (...args) => fetch(...args));
      await post("/gateway/search-timing", { ...first.row, ...(more.length ? { more } : {}) });
    } catch {
      status = 503;
    } finally {
      for (const { resolve } of burst) resolve(new Response(null, { status }));
    }
  }
}
