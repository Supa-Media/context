/**
 * The Areas page's metric readings from the gateway (`apps/mcp/src/live/metricsRoute.js`), worked out there over the
 * sheets the reader may read, so the page reads no sheet (Dev, 2026-12-01: the Areas page loads "super slow"; it read
 * every synced sheet whole, about 7 MB in a large workspace; Architect approved the route the same day).
 *
 * The rollback flag `areas.metrics-in-browser` expired on 2026-12-15 and is gone. An answer that does not come, or the
 * gateway's word that the workspace is not in its object (`not_object`), still falls back to working the metric out in
 * the browser.
 */

import { shownValue, type Period, type Value, type Worked } from "../../data/workOut";
import type { MetricNote } from "../../data/metrics";

/** The answer's shape this build reads (`metricsRoute.js` `METRICS_VERSION`). */
export const METRICS_VERSION = 1;
/** Metric notes one ask names at most (`metricsRoute.js` `MAX_METRICS`). */
export const MAX_METRICS = 40;
/** How long one ask may take before the page works the metrics out itself. */
export const METRICS_TIMEOUT_MS = 8_000;
/** How long a workspace that said it is busy (503) is left before it is asked the second and last time. */
export const BUSY_WAIT_MS = 1_500;

/** `POST /files/metrics` beside the MCP endpoint, or null for one this build cannot reach. */
export function metricsUrl(mcpEndpoint: string): string | null {
  try {
    const parsed = new URL(mcpEndpoint);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return `${parsed.origin}/files/metrics`;
  } catch {
    return null;
  }
}

export interface GatewayReading {
  readonly latest: Value;
  readonly now: boolean;
  readonly periods: readonly Period[];
  readonly newest: number | null;
}

const STATUSES = new Set(["ok", "no_data", "error", "hidden"]);

function valueOf(raw: unknown): Value | null {
  if (!raw || typeof raw !== "object") return null;
  const { value, status, note } = raw as Record<string, unknown>;
  if (typeof status !== "string" || !STATUSES.has(status)) return null;
  if (status === "ok") return typeof value === "number" && Number.isFinite(value) ? { value, status: "ok" } : null;
  return { value: null, status: status as Value["status"], ...(status === "error" && typeof note === "string" ? { note } : {}) };
}

/** The readings by metric path, or null for an answer this build cannot read (another version included). */
export function readingsAnswer(body: unknown): Map<string, GatewayReading | null> | null {
  if (!body || typeof body !== "object") return null;
  const { kind, version, readings } = body as Record<string, unknown>;
  if (kind !== "metricReadings" || version !== METRICS_VERSION || !Array.isArray(readings)) return null;
  const out = new Map<string, GatewayReading | null>();
  for (const raw of readings) {
    if (!raw || typeof raw !== "object") continue;
    const each = raw as Record<string, unknown>;
    if (typeof each.path !== "string") continue;
    if (each.found !== true) {
      out.set(each.path, null);
      continue;
    }
    const latest = valueOf(each.latest);
    if (latest === null) continue;
    const periods: Period[] = [];
    for (const period of Array.isArray(each.periods) ? each.periods : []) {
      const value = valueOf(period);
      const { from, to } = (period ?? {}) as Record<string, unknown>;
      if (value !== null && typeof from === "string" && typeof to === "string") periods.push({ ...value, from, to });
    }
    out.set(each.path, { latest, now: each.now === true, periods, newest: typeof each.newest === "number" && Number.isFinite(each.newest) ? each.newest : null });
  }
  return out;
}

/** A metric as the page draws it, from the gateway's reading; a note it could not find reads as hidden. */
export function workedOf(metric: MetricNote, reading: GatewayReading | null): Worked {
  if (reading === null) return { latest: { value: null, status: "hidden" }, now: false, periods: [], shown: shownValue({ value: null, status: "hidden" }, metric.format) };
  return { latest: reading.latest, now: reading.now, periods: reading.periods, shown: shownValue(reading.latest, metric.format) };
}

/** One ask of the gateway with the console grant: the readings, `"not_served"`, or null where none came. Refused once, re-minted once; busy once, asked again once. */
export async function askReadings(options: {
  url: string;
  paths: readonly string[];
  token: (refresh: false | { rejected: string }) => Promise<string>;
  fetchImpl?: typeof fetch;
  busyWaitMs?: number;
}): Promise<Map<string, GatewayReading | null> | "not_served" | null> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function" || options.paths.length === 0 || options.paths.length > MAX_METRICS) return null;
  const send = async (token: string) => {
    const abort = typeof AbortController === "function" ? new AbortController() : null;
    const deadline = setTimeout(() => abort?.abort(), METRICS_TIMEOUT_MS);
    try {
      const response = await doFetch(options.url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ version: METRICS_VERSION, metrics: options.paths }),
        ...(abort === null ? {} : { signal: abort.signal }),
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    } catch {
      return null;
    } finally {
      clearTimeout(deadline);
    }
  };
  let token: string;
  try {
    token = await options.token(false);
  } catch {
    return null;
  }
  let answer = await send(token);
  if (answer?.status === 401) {
    try {
      token = await options.token({ rejected: token });
    } catch {
      return null;
    }
    answer = await send(token);
  }
  if (answer?.status === 503) {
    // Reading every sheet here instead would ask far more of a workspace that is already busy.
    await new Promise((done) => setTimeout(done, options.busyWaitMs ?? BUSY_WAIT_MS));
    answer = await send(token);
  }
  if (answer?.status === 409) return "not_served";
  return answer?.status === 200 ? readingsAnswer(answer.body) : null;
}

/**
 * Every path's reading, asked `MAX_METRICS` at a time, all at once. A workspace that tracks more metrics than one ask
 * names would have the rest drawn "…" for good (the org chart, 2026-12-24). A batch that does not come is the whole ask not coming, as one ask was.
 */
export async function askEveryReading(options: Parameters<typeof askReadings>[0]): Promise<Awaited<ReturnType<typeof askReadings>>> {
  const batches: (readonly string[])[] = [];
  for (let at = 0; at < options.paths.length; at += MAX_METRICS) batches.push(options.paths.slice(at, at + MAX_METRICS));
  const answers = await Promise.all(batches.map((paths) => askReadings({ ...options, paths })));
  const all = new Map<string, GatewayReading | null>();
  for (const answer of answers) {
    if (answer === null || answer === "not_served") return answer;
    for (const [path, reading] of answer) all.set(path, reading);
  }
  return answers.length === 0 ? null : all;
}
