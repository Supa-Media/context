/**
 * `POST /files/metrics`: the Areas page's metric readings, worked out here over the sheets the reader may read, so the
 * app never downloads a sheet to draw a reading (Dev, 2026-12-01: the Areas page loads "super slow"; the app read every
 * synced sheet whole, about 7 MB in a large workspace, to work the metrics out in the browser). Approved by Architect,
 * 2026-12-01, as a route on the engine `orient` already uses (`orient/areaMetrics.js` `workMetric`).
 *
 * Asked `{version: 1, metrics: [path, …]}` with at most `MAX_METRICS` metric notes (`<data>/metrics/<name>.md`), it
 * answers `{kind: "metricReadings", version: 1, readings, complete}`, one reading per path asked, in order:
 *
 *   - `{path, found: false}` for a note the reader may not see, one that is not there, and one that is not a metric
 *     note, alike;
 *   - `{path, found: true, latest, now, periods, newest}` otherwise: `latest` and each of `periods` (oldest first, the
 *     current one last, `{from, to, value, status}`) are `{value, status}` with `status` `ok`, `no_data`, `error` (with
 *     a short `note`) or `hidden`; `newest` is the newest dated row's time in ms, or null.
 *
 * **A sheet the reader may not read is `hidden` and nothing else.** Each sheet is judged by `canSee` on its own path
 * with the session's granted names, and a sheet held back reads as a missing one to the engine, so a hidden metric
 * carries no value, no period, no newest row and no note: nothing that says the sheet exists or what is in it.
 *
 * Read from the workspace's object and its buckets, never the control plane: a workspace whose notes are not in its
 * object answers 409 `not_object`, and the app works the metric out as before. Parsed sheets are kept between requests
 * by their etags (`data/sheetCache.js`), with no time limit; the logs carry counts and timing only.
 */

import { canSee } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { normalizePath } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { factProps } from "../tree/facts.js";
import { workMetric } from "../orient/areaMetrics.js";
import { sheetCacheFor } from "../data/sheetCache.js";

export const METRICS_PATH = "/files/metrics";
/** The answer's shape; a change to it is a new version, and the app reads only the ones it knows. */
export const METRICS_VERSION = 1;
/** Metric notes one ask may name. */
export const MAX_METRICS = 40;
/** Periods each reading carries, the current one included: what the Areas page draws. */
export const METRIC_PERIODS = 7;
/** The largest answer: a reading is a few hundred bytes, so this holds every metric asked with room to spare. */
export const MAX_ANSWER_BYTES = 96 * 1024;

const MAX_BODY_BYTES = 16 * 1024;
const MAX_PATH = 1024;
const NOTE_CHARS = 160;
const METRIC_NOTE = /^(.+)\/metrics\/[^/]+\.md$/;

const notServed = () => json({ error: "not_object" }, 409);

/** The paths asked, or null for an ask this route does not take. */
async function askOf(request) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    if (Object.keys(body).some((key) => key !== "version" && key !== "metrics")) return null;
    if (body.version !== METRICS_VERSION || !Array.isArray(body.metrics) || body.metrics.length > MAX_METRICS) return null;
    const paths = [];
    for (const raw of body.metrics) {
      if (typeof raw !== "string" || raw.length > MAX_PATH || raw.includes("\0")) return null;
      const path = normalizePath(raw);
      if (!path) return null;
      if (!paths.includes(path)) paths.push(path);
    }
    return paths;
  } catch {
    return null;
  }
}

/** One engine result as the app draws it: a sheet it cannot read is `hidden`, with nothing more. */
export function valueOf(result) {
  if (result?.status === "error" && String(result.note ?? "").startsWith("can't read ")) return { value: null, status: "hidden" };
  if (result?.status === "ok" && typeof result.value === "number" && Number.isFinite(result.value)) return { value: result.value, status: "ok" };
  if (result?.status === "no_data") return { value: null, status: "no_data" };
  const note = typeof result?.note === "string" ? result.note.slice(0, NOTE_CHARS) : "";
  return { value: null, status: "error", ...(note === "" ? {} : { note }) };
}

/** A worked metric as the answer carries it. A hidden one says nothing past "hidden". */
export function readingOf(path, worked) {
  if (!worked.parsed.ok) {
    return { path, found: true, latest: { value: null, status: "error", note: String(worked.parsed.error?.message ?? "the formula can't be read").slice(0, NOTE_CHARS) }, now: false, periods: [], newest: null };
  }
  const latest = valueOf(worked.latest);
  const periods = worked.series.map((period) => ({ from: String(period.from), to: String(period.to), ...valueOf(period) }));
  if (latest.status === "hidden" || periods.some((period) => period.status === "hidden")) {
    return { path, found: true, latest: { value: null, status: "hidden" }, now: false, periods: [], newest: null };
  }
  return { path, found: true, latest, now: worked.latest?.now === true, periods, newest: Number.isFinite(worked.newest) ? worked.newest : null };
}

/** Serves the readings for `session` on `store` and logs how it went: counts and timing, never a path or a value. */
export async function handleMetrics(request, store, session) {
  const started = Date.now();
  const outcome = await serveMetrics(request, store, session);
  console.log(JSON.stringify({ event: "metric_readings", status: outcome.response.status, ...outcome.counts, ms: Date.now() - started }));
  return outcome.response;
}

async function serveMetrics(request, store, session) {
  const done = (response, counts = {}) => ({ response, counts });
  if (request.method !== "POST") return done(json({ error: "method_not_allowed" }, 405));
  if (!hasScope(session, SCOPE_READ)) return done(json({ error: "forbidden" }, 403));
  const paths = await askOf(request);
  if (paths === null) return done(json({ error: "invalid_request" }, 400));
  // Only a workspace whose notes are in its object is served here: never through the control plane.
  if (objectReader(store?.objectReading ?? {}) === null) return done(notServed());
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return done(json({ error: "unavailable" }, 503));
  const { rules, overrides } = privacy;
  const groups = session.grantedGroups;
  const seen = paths.filter((path) => METRIC_NOTE.test(path) && canSee(path, session.scope, rules, overrides, groups));
  const props = seen.length === 0 ? new Map() : await factProps(store, seen);
  if (props === null) return done(notServed());

  // One read of each sheet per ask, and between asks one per stored etag.
  const shared = sheetCacheFor(session.workspaceId);
  const thisAsk = new Map();
  const cache = {
    get: (path, etag) => {
      const own = thisAsk.get(path);
      if (own !== undefined && own.etag === etag) return own.sheet;
      return shared.get(path, etag);
    },
    set: (path, etag, sheet, size) => {
      thisAsk.set(path, { etag, sheet });
      shared.set(path, etag, sheet, size);
    },
  };
  const now = Date.now();
  const readings = [];
  let bytes = 0;
  let complete = true;
  let hidden = 0;
  for (const path of paths) {
    const properties = seen.includes(path) ? props.get(path)?.props?.properties : undefined;
    let reading = { path, found: false };
    if (properties && typeof properties === "object") {
      const dataFolder = METRIC_NOTE.exec(path)[1];
      const worked = await workMetric(store, session.scope, rules, overrides, { path, properties }, dataFolder, { at: now, periods: METRIC_PERIODS, groups, cache }).catch(() => null);
      reading = worked === null ? { path, found: true, latest: { value: null, status: "error" }, now: false, periods: [], newest: null } : readingOf(path, worked);
    }
    const size = JSON.stringify(reading).length + 1;
    if (bytes + size > MAX_ANSWER_BYTES) {
      complete = false;
      break;
    }
    bytes += size;
    if (reading.latest?.status === "hidden") hidden += 1;
    readings.push(reading);
  }
  return done(json({ kind: "metricReadings", version: METRICS_VERSION, readings, complete }), { asked: paths.length, served: readings.length, hidden, complete });
}
