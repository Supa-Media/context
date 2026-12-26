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
 * object answers 409 `not_object`, and the app works the metric out as before. One whose object is too busy to answer is
 * 503 `workspace_busy`, which the app asks again once, and a sheet that could not be read is an `error`, never `hidden`. Parsed sheets are kept between requests
 * by their etags (`data/sheetCache.js`), with no time limit; the logs carry counts and timing only.
 *
 * Most of an ask is waiting on the workspace's object, 0.5 to 5 seconds a call when it is busy (production, 2026-12-24:
 * 13 and 20 seconds for 40 metrics, where the app waits 8). So every sheet is found in one lookup, which says each
 * one's size (`workspaceStore/lookupBody.js` `withSheets`), and they are read side by side from the files bucket, where
 * a sheet's bytes are kept. Metrics that read the same sheets are worked out one after another, and a sheet is let go once the last of
 * them is done. Before it reads, an ask takes room for all its sheets, out of one amount every ask in this isolate
 * shares (`data/sheetRoom.js`), and waits for it when there is none; one larger than all of it works a group at a
 * time, alone. Only the columns those metrics name are kept of each sheet (`data/narrowSheet.js`).
 */

import { canSee } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { normalizePath } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader, WorkspaceBusy } from "../store/objectLookup.js";
import { workMetric } from "../orient/areaMetrics.js";
import { metricSheets } from "../orient/metricSheets.js";
import { MAX_SHEET_BYTES } from "../sheets/csv.js";
import { sheetCacheFor } from "../data/sheetCache.js";
import { isolateSheetRoom, SHEET_ROOM_BYTES } from "../data/sheetRoom.js";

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

const notServed = () => json({ error: "not_object" }, 409);
/** The object could not answer now. Never `notServed`: the app then reads every sheet itself, which adds to the load. */
const busy = () => json({ error: "workspace_busy" }, 503);
/** Said of a metric whose sheet could not be read this time; never `hidden`, which says the reader may not see it. */
const UNREAD = "its data couldn't be read just now";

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

/** The notes in groups that read the same sheets. */
function bySheet(notes, sheets) {
  const groups = new Map();
  for (const each of notes) {
    const key = [...sheets.get(each.note.path)].sort().join("\n");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(each);
  }
  return [...groups.values()];
}

/**
 * One ask's sheets, each read once and held only until the last metric that names it is `done`, over `shared`. A sheet
 * is kept there with the columns it was read for, since another ask may name others. `chars` counts the text read,
 * and each sheet read is a `step`.
 */
function askCache(shared, sheets, columns, step) {
  const kept = (path) => (columns.has(path) ? `${path}\u0000${[...columns.get(path)].sort().join("\u0000")}` : path);
  let chars = 0;
  let read = 0;
  const left = new Map();
  for (const paths of sheets.values()) for (const path of paths) left.set(path, (left.get(path) ?? 0) + 1);
  const holding = new Map();
  const reading = new Map();
  const hold = (path, sheet) => {
    if (left.get(path) > 0) holding.set(path, sheet);
    return sheet;
  };
  return {
    held: (path) => holding.get(path),
    has: (path) => shared.has(kept(path)),
    once: (path, read) => {
      if (!reading.has(path)) reading.set(path, read().finally(() => reading.delete(path)));
      return reading.get(path);
    },
    chars: () => chars,
    get: (path, etag) => {
      const sheet = shared.get(kept(path), etag);
      return sheet === undefined ? undefined : hold(path, sheet);
    },
    set: (path, etag, sheet, size) => {
      chars += size;
      step("sheet", { n: (read += 1), chars: size });
      hold(path, sheet);
      shared.set(kept(path), etag, sheet, size);
    },
    missing: (path) => hold(path, null),
    done: (note) => {
      for (const path of sheets.get(note) ?? []) {
        left.set(path, left.get(path) - 1);
        if (left.get(path) === 0) holding.delete(path);
      }
    },
  };
}

/**
 * The notes, their sources and every sheet's lookup in one call to the object (`workspaceStore/metricsLookup.js`):
 * `store` answers from it the facts it holds and asks for any other, and `given` is the lookup's rows by path. An
 * object that does not answer it (one not yet deployed) leaves both as they were, and each is asked on its own.
 */
async function openMetrics(reader, store, paths) {
  const asBefore = { store, given: null };
  if (paths.length === 0) return asBefore;
  let answer;
  try {
    answer = await reader.client.rows.lookup({ paths, ...reader.judged, ...reader.place, metrics: true });
  } catch (error) {
    reader.log("workspace_object_lookup_failed", { workspaceId: reader.workspaceId, error: String(error?.message ?? error) });
    throw new WorkspaceBusy("metrics failed");
  }
  if (reader.settledBehind(answer)) throw new WorkspaceBusy("metrics behind");
  const { asked, props } = answer?.metrics ?? {};
  if (!Array.isArray(asked) || !Array.isArray(props) || !Array.isArray(answer.rows)) return asBefore;
  const held = new Set(asked);
  const treeFacts = async (request) => {
    if (request.ask !== "props" || !request.paths.every((path) => held.has(path))) return await store.treeFacts(request);
    const wanted = new Set(request.paths);
    return { served: true, props: props.filter((row) => wanted.has(row?.path)) };
  };
  return { store: { treeFacts }, given: new Map(answer.rows.map((row) => [row?.path, row])) };
}

/**
 * Every sheet at `paths` found in one lookup: `view`, the store to read them from, and `bytes`, all of them
 * together. One whose size the lookup did not say counts as the largest a sheet may be. `paths` are only
 * those the reader's own `canSee` passed, and `sheetAt` judges each again before it reads.
 */
async function findSheets(store, paths, given) {
  const unknown = { view: store, bytes: paths.length * MAX_SHEET_BYTES };
  if (paths.length === 0 || typeof store.oneRead !== "function") return unknown;
  const view = store.oneRead(store);
  let bytes = 0;
  try {
    await view.prime(paths, { withSheets: true, given });
    for (const path of paths) {
      const row = await view.noteAt(path);
      bytes += row === null ? 0 : (row.size ?? MAX_SHEET_BYTES);
    }
  } catch {
    // The view remembers a failed lookup, which would hide every metric: each sheet is then found on its own.
    return unknown;
  }
  return { view, bytes };
}

/**
 * Serves the readings for `session` on `store` and logs how it went: counts and timing, never a path or a value. The
 * line as it starts is what shows an ask that never finished: one the app gave up on, or one that ran out of memory,
 * leaves no other (Dev, 2026-12-24: five stretches of production had no finished read at all). An ask the app gave up
 * on is still finished behind it, so its line says how long it took. The steps between (Dev, 2026-12-24: two more
 * asks that never finished, after two fixes) say how far one that died had got.
 */
export function handleMetrics(request, store, session, ctx) {
  const answer = answerMetrics(request, store, session);
  ctx?.waitUntil?.(answer.catch(() => null));
  return answer;
}

async function answerMetrics(request, store, session) {
  const started = Date.now();
  console.log(JSON.stringify({ event: "metric_readings_started" }));
  const step = (name, counts = {}) => console.log(JSON.stringify({ event: "metric_readings_step", step: name, ...counts, ms: Date.now() - started }));
  let outcome;
  try {
    outcome = await serveMetrics(request, store, session, step);
  } catch (error) {
    if (error instanceof WorkspaceBusy) {
      console.log(JSON.stringify({ event: "metric_readings", status: 503, reason: error.reason, ms: Date.now() - started }));
      return busy();
    }
    console.log(JSON.stringify({ event: "metric_readings", status: 500, ms: Date.now() - started }));
    throw error;
  }
  console.log(JSON.stringify({ event: "metric_readings", status: outcome.response.status, ...outcome.counts, ms: Date.now() - started }));
  return outcome.response;
}

async function serveMetrics(request, store, session, step) {
  const done = (response, counts = {}) => ({ response, counts });
  if (request.method !== "POST") return done(json({ error: "method_not_allowed" }, 405));
  if (!hasScope(session, SCOPE_READ)) return done(json({ error: "forbidden" }, 403));
  const paths = await askOf(request);
  if (paths === null) return done(json({ error: "invalid_request" }, 400));
  // Only a workspace whose notes are in its object is served here: never through the control plane.
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null) return done(notServed());
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return done(json({ error: "unavailable" }, 503));
  step("session");
  const { rules, overrides } = privacy;
  const groups = session.grantedGroups;
  const opened = await openMetrics(reader, store, paths.filter((path) => canSee(path, session.scope, rules, overrides, groups)));
  step("props", { n: opened.given?.size ?? 0 });

  const at = Date.now();
  const found = await metricSheets(opened.store, session.scope, rules, overrides, paths, groups);
  if (found === null) return done(notServed());
  const { notes, links, sheets, columns, named } = found;
  step("inputs", { n: columns.size });
  const { view, bytes: size } = await findSheets(store, named, opened.given);
  step("found", { n: named.length, chars: size });
  const room = await isolateSheetRoom.take(size);
  step("room", { n: room.waited });
  const cache = askCache(sheetCacheFor(session.workspaceId), sheets, columns, (name, counts) => {
    room.touch();
    step(name, counts);
  });
  const dates = new WeakMap();
  const worked = new Map();
  const work = async ({ note, dataFolder }) => {
    const each = await workMetric(view, session.scope, rules, overrides, note, dataFolder, { at, periods: METRIC_PERIODS, groups, cache, links, columns, dates }).catch(() => null);
    worked.set(note.path, each === null ? { path: note.path, found: true, latest: { value: null, status: "error", note: UNREAD }, now: false, periods: [], newest: null } : readingOf(note.path, each));
    cache.done(note.path);
  };
  const workGroup = async (group) => {
    for (const each of group) await work(each);
  };
  const all = bySheet(notes, sheets);
  try {
    if (size <= SHEET_ROOM_BYTES) await Promise.all(all.map(workGroup));
    else for (const group of all) await workGroup(group);
  } finally {
    room.release();
  }
  step("worked", { n: worked.size });

  const readings = [];
  let bytes = 0;
  let complete = true;
  let hidden = 0;
  for (const path of paths) {
    const reading = worked.get(path) ?? { path, found: false };
    const size = JSON.stringify(reading).length + 1;
    if (bytes + size > MAX_ANSWER_BYTES) {
      complete = false;
      break;
    }
    bytes += size;
    if (reading.latest?.status === "hidden") hidden += 1;
    readings.push(reading);
  }
  return done(json({ kind: "metricReadings", version: METRICS_VERSION, readings, complete }), { asked: paths.length, served: readings.length, hidden, complete, chars: cache.chars() });
}
