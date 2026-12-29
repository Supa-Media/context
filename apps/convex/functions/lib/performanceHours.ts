/** Owners' hourly performance sheet. No route or identifier crosses the export boundary. */
const HOUR = 3_600_000;
const limits = { blank: Infinity, tap: 200, reopen: 1000, notes: 2000, mail: 2000, visible: 200, saved: 3000 };
type Action = keyof typeof limits;
type Point = Record<string, unknown>;
type Bucket = { version: string; action: Action; platform: string; hour: string; samples: number; n: number; hits: number; failed: number; frozen: number; times: [number, number][] };

function actionOf({ kind, name }: Point): Action | undefined {
  if (typeof name !== "string") return;
  if (kind === "wait") {
    if (name === "page-root") return "blank";
    if (name === "mail-shown") return "visible";
    if (name === "mail-saved") return "saved";
    if (name === "tap-frame") return "tap";
    if (name === "page-return") return "reopen";
  }
  if (kind !== "open") return;
  if (/^\/(mail|agent-mail)(\/|$)/.test(name)) return "mail";
  if (name === "/console/:context/:value" || /^\/(note|folder|notes)(\/|$)/.test(name)) return "notes";
}

function summary({ times, version, ...row }: Bucket) {
  void version;
  times.sort(([a], [b]) => a - b);
  function percentile(q: number) {
    let rank = Math.ceil(q * (row.n - row.failed));
    for (const [ms, weight] of times) if ((rank -= weight) <= 0) return String(ms);
    return "";
  }
  return { id: [row.hour, row.action, row.platform].join(":"), ...row, p50: percentile(0.5), p95: percentile(0.95) };
}

export function performanceWindow(now: number, environment?: string) {
  const until = Math.floor(now / HOUR) * HOUR;
  const from = until - 2 * HOUR;
  const suffix = environment === "staging" ? "_staging" : environment === "preview" ? "_preview" : "";
  const query = `SELECT timestamp, blob2 AS kind, blob3 AS name, blob4 AS state, blob5 AS platform, blob6 AS build, double2 AS ms, _sample_interval AS weight FROM context_calls${suffix} ` +
    `WHERE blob1 = 'app' AND timestamp >= toDateTime(${(from - HOUR) / 1000}) AND timestamp < toDateTime(${until / 1000}) ` +
    "AND (blob2 = 'open' OR (blob2 = 'wait' AND blob3 IN ('mail-shown','mail-saved','tap-frame','page-return','page-root'))) LIMIT 20001";
  return { from, until, query };
}

export function performanceHours(points: Point[] | string, now: number) {
  try {
    return aggregate(points, now);
  } catch {
    // A failure in this optional report must not prevent any other usage export.
    return { error: "Performance timings unavailable or incomplete.", rows: undefined };
  }
}

function aggregate(points: Point[] | string, now: number) {
  if (typeof points === "string" || points.length > 20000) return { error: "Performance timings unavailable or incomplete." };
  const { from, until } = performanceWindow(now);
  const groups = new Map<string, Bucket>();
  for (const point of points) {
    if (!point || typeof point !== "object" || Array.isArray(point)) return { error: "Malformed performance timing." };
    const action = actionOf(point);
    const { timestamp, platform, state } = point;
    if (!action || typeof timestamp !== "string" || typeof platform !== "string" || !/^(web|web-phone|ios|android|desktop)$/.test(platform)) continue;
    if (state !== "ok" && state !== "failed" && state !== "stopped") continue;
    const at = Date.parse(timestamp.includes("T") ? timestamp : timestamp.replace(" ", "T") + "Z");
    const numeric = (value: unknown) => typeof value === "number" || (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value));
    if (!numeric(point.ms) || !numeric(point.weight)) return { error: "Malformed performance timing." };
    const ms = Number(point.ms);
    const weight = Number(point.weight);
    if (at < from - HOUR || at >= until) continue;
    if (!Number.isFinite(at) || !Number.isSafeInteger(weight) || weight < 1 || !Number.isFinite(ms) || ms < 0) return { error: "Malformed performance timing." };
    const hour = new Date(Math.floor(at / HOUR) * HOUR).toISOString();
    for (const label of [platform, "all"]) {
      const key = [hour, action, label].join(":");
      const version = typeof point.build === "string" && /^[a-f0-9-]{36}$/.test(point.build) ? point.build : "";
      const group: Bucket = groups.get(key) ?? { version, hour, action, platform: label, samples: 0, n: 0, failed: 0, hits: 0, frozen: 0, times: [] };
      if (group.version !== version) group.version = "";
      group.samples++;
      group.n += weight;
      if (state === "ok") {
        group.times.push([ms, weight]);
        if (ms <= limits[action]) group.hits += weight;
      } else group.failed += weight;
      if (action === "tap" && ms > 500) group.frozen += weight;
      groups.set(key, group);
    }
  }
  const rows = [...groups.values()].filter((group) => Date.parse(group.hour) >= from).map(summary);
  return { rows: [...rows, ...releaseChecks(groups, from)] };
}

// Compare only adjacent complete hours with one receiving Worker version each.
// A signal marks a newly missed target on a comparable platform, never proof of causality.
function releaseChecks(groups: Map<string, Bucket>, from: number) {
  const results = new Map<string, boolean>();
  for (const group of groups.values()) {
    const { hour, platform, action, version } = group;
    if (!version || action === "blank" || platform === "all" || Date.parse(hour) < from || group.times.length < 20) continue;
    const prior = groups.get([new Date(Date.parse(hour) - HOUR).toISOString(), action, platform].join(":"));
    if (!prior?.version || prior.version === version || prior.times.length < 20) continue;
    const breached = Number(summary(prior).p95) <= limits[action] && Number(summary(group).p95) > limits[action];
    results.set(hour, breached || results.get(hour) === true);
  }
  return [...results].map(([hour, missed]) => ({
    id: hour + ":release:all", hour, platform: "all", action: "release", samples: 1, n: 1,
    failed: Number(missed), hits: Number(!missed), frozen: 0, p50: "", p95: "",
  }));
}
