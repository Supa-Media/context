/** Owners' hourly performance sheet. No route or identifier crosses the export boundary. */
const HOUR = 3_600_000;
const limits = { tap: 200, reopen: 1000, notes: 2000, mail: 2000, visible: 200, saved: 3000 };
type Action = keyof typeof limits;
type Point = Record<string, unknown>;
type Bucket = { action: Action; platform: string; hour: string; samples: number; n: number; hits: number; failed: number; frozen: number; times: [number, number][] };

function actionOf({ kind, name }: Point): Action | undefined {
  if (typeof name !== "string") return;
  if (kind === "wait") {
    if (name === "mail-shown") return "visible";
    if (name === "mail-saved") return "saved";
    if (name === "tap-frame") return "tap";
    if (name === "page-return") return "reopen";
  }
  if (kind !== "open") return;
  if (/^\/(mail|agent-mail)(\/|$)/.test(name)) return "mail";
  if (name.startsWith("/console/:context/") || /^\/(note|folder|notes)(\/|$)/.test(name)) return "notes";
}

function summary({ times, ...row }: Bucket) {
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
  const query = `SELECT timestamp, blob2 AS kind, blob3 AS name, blob4 AS state, blob5 AS platform, double2 AS ms, _sample_interval AS weight FROM context_calls${suffix} ` +
    `WHERE blob1 = 'app' AND timestamp >= toDateTime(${from / 1000}) AND timestamp < toDateTime(${until / 1000}) ` +
    "AND (blob2 = 'open' OR (blob2 = 'wait' AND blob3 IN ('mail-shown','mail-saved','tap-frame','page-return'))) LIMIT 20001";
  return { from, until, query };
}

export function performanceHours(points: Point[] | string, now: number) {
  if (typeof points === "string" || points.length > 20000) return { error: "Performance timings unavailable or incomplete." };
  const { from, until } = performanceWindow(now);
  const groups = new Map<string, Bucket>();
  for (const point of points) {
    const action = actionOf(point);
    const { timestamp, platform, state } = point;
    if (!action || typeof timestamp !== "string" || typeof platform !== "string" || !/^(web|web-phone|ios|android|desktop)$/.test(platform)) continue;
    if (state !== "ok" && state !== "failed" && state !== "stopped") continue;
    const at = Date.parse(timestamp.includes("T") ? timestamp : timestamp.replace(" ", "T") + "Z");
    const ms = Number(point.ms);
    const weight = Number(point.weight);
    if (!(at >= from && at < until) || !Number.isSafeInteger(weight) || weight < 1 || point.ms == null || point.ms === "" || !Number.isFinite(ms) || ms < 0) continue;
    const hour = new Date(Math.floor(at / HOUR) * HOUR).toISOString();
    for (const label of [platform, "all"]) {
      const key = [hour, action, label].join(":");
      const group: Bucket = groups.get(key) ?? { hour, action, platform: label, samples: 0, n: 0, failed: 0, hits: 0, frozen: 0, times: [] };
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
  return { rows: [...groups.values()].map(summary) };
}
