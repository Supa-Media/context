/**
 * An area's metric worked out for the reader, so a bot told to move it knows where it stands without researching it
 * (Seyi, 2026-11-26, the area routines backlog: every routine push carries "the metric's name, target, definition path
 * and current computed value plus recent readings (Context computes them; bots can't over MCP)").
 *
 * Worked out with the same engine as the app (`../data/formula`), over the sheets **this connection** may read: a sheet
 * it cannot see and one that is not there both read as "can't read", and the value says "hidden", so a metric never
 * tells anyone a sheet they cannot see exists (`docs/decisions/data-and-metrics.md`). The metric's own note must be
 * visible too, or the metric is "not found", whatever it is called.
 */

import { evaluate, formatValue, held, isRightNow, newestRowAt, parseFormula, plainReading, series } from "../data/formula/index.js";
import { columnKey } from "../data/formula/parse.js";
import { formulaRefs } from "../data/formula/refs.js";
import { narrowSheet } from "../data/narrowSheet.js";
import { linkedSheets } from "../data/sheetLinks.js";
import { canSee } from "../privacy/engine.js";
import { parseSheet } from "../sheets/csv.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { factProps } from "../tree/facts.js";
import { isNotePath, withoutTextExtension } from "../../../../packages/shared/src/fileKinds.cjs";

/** Periods a reading lists, the current one last. */
const PERIODS_SHOWN = 6;
/** Sheets one metric may read: a formula names a few. */
const MAX_SHEETS = 12;

const word = (value) => (typeof value === "string" ? value.trim() : Array.isArray(value) ? String(value[0] ?? "").trim() : "");

/**
 * `Monthly cost · target under $600` → `{name: "Monthly cost", target: "under $600"}`. A target not agreed yet,
 * `· proposed target 200`, adds `proposed: true` (the app draws it with no verdict: `areas/seat.ts` `parseMetric`).
 */
export function metricOfLine(line) {
  const text = word(line);
  if (text === "") return null;
  const match = /^(.*?)\s*·\s*(proposed\s+)?target\s+(.+)$/i.exec(text);
  if (!match) return { name: text, target: null };
  const metric = { name: match[1].trim(), target: match[3].trim() };
  return match[2] ? { ...metric, proposed: true } : metric;
}

/** The metric note this connection sees whose `metric:` (or file name) is `name`: `{path, properties}` or null. */
async function metricNote(store, entries, dataFolder, name) {
  const prefix = `${dataFolder}/metrics/`;
  const paths = entries.map(({ key }) => key).filter((key) => key.startsWith(prefix) && isNotePath(key) && !key.slice(prefix.length).includes("/"));
  if (paths.length === 0) return null;
  const props = await factProps(store, paths);
  const wanted = name.toLowerCase();
  const slug = wanted.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  for (const path of paths) {
    const properties = props?.get(path)?.props?.properties ?? {};
    const file = withoutTextExtension(path.slice(prefix.length)).toLowerCase();
    if (word(properties.metric).toLowerCase() === wanted || (word(properties.metric) === "" && file === slug)) return { path, properties };
  }
  return null;
}

/**
 * A sheet's text parsed as the app and the engine read it, or null for one too large to read. With `columns`, only the
 * cells of those columns are kept (`data/narrowSheet.js`).
 */
function sheetOf(text, columns) {
  if (columns !== undefined) return narrowSheet(text, columns);
  const sheet = parseSheet(text);
  return sheet.tooLarge ? null : { columns: sheet.columns, rows: sheet.rows };
}

async function textOf(object) {
  return typeof object.text === "function" ? await object.text() : new TextDecoder().decode(new Uint8Array(await object.arrayBuffer()));
}

/**
 * A sheet's rows as this connection reads them, or null (missing and unseen alike). `cache` (`data/sheetCache.js`)
 * keeps a parsed sheet by its stored etag; it is asked only after this connection's own `canSee` passed, never instead.
 * One made for a single ask (`live/metricsRoute.js`) also answers `held`, a sheet that ask has already read, and
 * `once`, which hands two metrics that want a sheet at the same time one read of it. `versionOf`, where it has one,
 * says the stored version its one lookup already named, so no sheet is asked for it again. For such an ask a read that
 * failed is thrown, never null: null is drawn as hidden, which would say the reader may not see it.
 */
async function sheetAt(store, scope, rules, overrides, path, groups, cache, columns) {
  if (!canSee(path, scope, rules, overrides, groups)) return null;
  try {
    if (!cache) {
      const object = await getWithLegacyFallback(store, path);
      return object ? sheetOf(await textOf(object), columns) : null;
    }
    const already = cache.held?.(path);
    if (already !== undefined) return already;
    const read = () => readThrough(store, path, cache, columns);
    return await (cache.once ? cache.once(path, read) : read());
  } catch (error) {
    if (cache?.once) throw error;
    return null;
  }
}

/** A sheet from `cache` while its stored etag stands, else read and kept there. */
async function readThrough(store, path, cache, columns) {
  let etag = cache.versionOf?.(path) ?? null;
  if (etag === null) {
    // With no version kept there is nothing the stored etag could match, so it isn't asked for.
    const looked = typeof store.head === "function" && cache.has?.(path) !== false;
    const head = looked ? await store.head(path).catch(() => null) : null;
    etag = typeof head?.etag === "string" && head.etag !== "" ? head.etag : null;
  }
  const kept = etag === null ? undefined : cache.get(path, etag);
  if (kept !== undefined) return kept;
  const object = await getWithLegacyFallback(store, path);
  if (!object) {
    cache.missing?.(path);
    return null;
  }
  const text = await textOf(object);
  const sheet = sheetOf(text, columns);
  const stored = typeof object.etag === "string" && object.etag !== "" ? object.etag : etag;
  if (stored !== null) cache.set(path, stored, sheet, text.length);
  return sheet;
}

/** The sheet a "right now" metric's readings are kept in, beside its note. */
export const keptSheetOf = (path) => `${withoutTextExtension(path)}.csv`;

/** The sheets a formula reads, `[{source, dataset}]`, at most `MAX_SHEETS`. */
function inputsOf(ast) {
  const wanted = [];
  const walk = (node) => {
    if (node?.type === "agg") wanted.push({ source: node.source, dataset: node.dataset });
    else if (node?.type === "binary") {
      walk(node.left);
      walk(node.right);
    }
  };
  walk(ast);
  return wanted.slice(0, MAX_SHEETS);
}

/** The path a formula's `source/dataset` names, by the sheets that source's about note links. */
const pathOf = (dataFolder, { source, dataset }, links) =>
  links.find((each) => each.name.toLowerCase() === String(dataset).toLowerCase())?.path ?? `${dataFolder}/${source}/${dataset}.csv`;

/** The sheets each of `abouts` links, by its path, in one read; one this connection cannot see links none. */
async function linksIn(store, scope, rules, overrides, abouts, groups, { throws = false } = {}) {
  const seen = abouts.filter((path) => canSee(path, scope, rules, overrides, groups));
  const props = seen.length === 0 ? null : await factProps(store, seen, { throws });
  return new Map(abouts.map((path) => [path, linkedSheets(props?.get(path)?.props?.properties ?? {})]));
}

/**
 * What several metrics read together: `links` (each source's linked sheets, by its about note, one read for all of
 * them), `sheets`, each note's sheet paths by the note's path, so a caller can work out the ones that share a sheet
 * one after another, and `columns`, the columns they read of each sheet. Paths only: `sheetAt` still judges and reads
 * each sheet. Throws where the sources could not be read: their linked sheets would else read as missing.
 */
export async function metricInputs(store, scope, rules, overrides, notes, { groups } = {}) {
  const inputs = notes.map(({ note, dataFolder }) => {
    const parsed = parseFormula(word(note.properties.formula));
    return { path: note.path, dataFolder, ast: parsed.ok ? parsed.ast : null, on: word(note.properties.on), wanted: parsed.ok ? inputsOf(parsed.ast) : [] };
  });
  const aboutOf = (dataFolder, source) => `${dataFolder}/${source}/about.md`;
  const abouts = [...new Set(inputs.flatMap(({ dataFolder, wanted }) => wanted.map(({ source }) => aboutOf(dataFolder, source))))];
  const links = await linksIn(store, scope, rules, overrides, abouts, groups, { throws: true });
  const sheets = new Map(
    inputs.map(({ path, dataFolder, wanted }) => [path, [...new Set(wanted.map((each) => pathOf(dataFolder, each, links.get(aboutOf(dataFolder, each.source)))))]]),
  );
  const columns = new Map();
  for (const { dataFolder, ast, on } of inputs) if (ast !== null) columnsOf(ast, on, (input) => pathOf(dataFolder, input, links.get(aboutOf(dataFolder, input.source)) ?? []), columns);
  return { links, sheets, columns };
}

/** Adds to `into`, by sheet path, the columns `ast` reads and the one that places its rows in time. */
function columnsOf(ast, on, pathFor, into = new Map()) {
  for (const { source, dataset, column } of formulaRefs(ast)) {
    const path = pathFor({ source, dataset });
    if (!into.has(path)) into.set(path, new Set());
    into.get(path).add(columnKey(column));
    if (on) into.get(path).add(columnKey(on));
  }
  return into;
}

/**
 * One metric note worked out over the sheets this connection may read: the one engine for `orient`, routine briefs
 * and the app's Areas page (`live/metricsRoute.js`). `note` is `{path, properties}` and `dataFolder` the folder its
 * `metrics/` is in. Answers `{parsed, every, format, empty, latest, series, newest}`: `latest` and each of `series`
 * (oldest first, the current period last) are the engine's results, `newest` the newest dated row across the sheets
 * read. Every sheet is judged by `canSee` on its own path, with `groups` the session's granted names. A caller working
 * out several metrics hands each the same `cache`, `links` and `columns` (`metricInputs`) and `dates` (`evaluate.js`).
 */
export async function workMetric(store, scope, rules, overrides, note, dataFolder, { at = Date.now(), periods = PERIODS_SHOWN, groups, cache, links, columns, dates } = {}) {
  const formula = word(note.properties.formula);
  const every = word(note.properties.every) || "week";
  const format = word(note.properties.format);
  // `on:` names the date column that places rows in a period, as the app reads it; none is each sheet's first.
  const on = word(note.properties.on);
  // `empty:` is what a period with no rows reads as, a count of nothing rather than missing data.
  const empty = word(note.properties.empty).slice(0, 40);
  // `hold: last`: a current period with no rows reads as the newest earlier one that has a value (`held`).
  const hold = word(note.properties.hold).toLowerCase() === "last";
  const parsed = parseFormula(formula);
  if (!parsed.ok) return { parsed, every, format, empty, latest: null, series: [], newest: null };

  // Each input read once, as the app reads it: `<data>/<source>/<dataset>.csv`, or a sheet its source's about links.
  const sheets = new Map();
  const linksOf = links ?? new Map();
  const linked = async ({ source }) => {
    const about = `${dataFolder}/${source}/about.md`;
    if (!linksOf.has(about)) linksOf.set(about, (await linksIn(store, scope, rules, overrides, [about], groups)).get(about));
    return linksOf.get(about);
  };
  const inputs = inputsOf(parsed.ast);
  for (const input of inputs) await linked(input);
  const pathFor = (input) => pathOf(dataFolder, input, linksOf.get(`${dataFolder}/${input.source}/about.md`) ?? []);
  const wanted = columns ?? columnsOf(parsed.ast, on, pathFor);
  const reading = [];
  const failed = [];
  for (const input of inputs) {
    const key = `${input.source}\u0000${input.dataset}`.toLowerCase();
    if (sheets.has(key)) continue;
    const path = pathFor(input);
    sheets.set(key, null);
    const read = sheetAt(store, scope, rules, overrides, path, groups, cache, wanted.get(path)).then((sheet) => sheets.set(key, sheet), (error) => failed.push(error));
    // Side by side only where the ask has taken room for them all (`live/metricsRoute.js`); else one after another.
    if (cache?.once) reading.push(read);
    else await read;
  }
  // Thrown only once every read has ended, so none is still going when the ask gives its room back.
  await Promise.all(reading);
  if (failed.length > 0) throw failed[0];
  const rowsOf = (source, dataset) => sheets.get(`${source}\u0000${dataset}`.toLowerCase()) ?? null;
  // Only a "right now" metric has readings kept in a sheet of its own; for any other there is none to look for.
  const now = isRightNow(parsed.ast, { rowsOf, ...(on ? { on } : {}) }) === true;
  const kept = now ? await sheetAt(store, scope, rules, overrides, keptSheetOf(note.path), groups, cache) : null;
  const ctx = { rowsOf, every, now: at, dates: dates ?? new WeakMap(), ...(on ? { on } : {}), ...(kept ? { kept } : {}) };
  let newest = null;
  for (const sheet of sheets.values()) {
    const last = sheet === null ? null : newestRowAt(sheet, ctx.dates);
    if (last !== null && (newest === null || last > newest)) newest = last;
  }
  const worked = series(parsed.ast, ctx, periods);
  const latest = evaluate(parsed.ast, ctx);
  return { parsed, every, format, empty, latest: hold ? held(latest, worked) : latest, series: worked, newest };
}

/**
 * A value as said: "$412.00", "hidden" (a sheet this connection can't read), "no data" (or the note's `empty:` words,
 * "no reports", for a period with no rows) or "can't be worked out".
 */
function said(result, format, empty = "") {
  if (result.status === "ok" && typeof result.value === "number") {
    const value = formatValue(result.value, format || undefined);
    return result.held ? `${value} (held from ${String(result.from).slice(0, 10)}: no rows yet this period)` : value;
  }
  if (result.status === "error" && String(result.note ?? "").startsWith("can't read ")) return "hidden";
  if (result.status === "no_data") return empty || "no data";
  return `can't be worked out${result.note ? ` (${result.note})` : ""}`;
}

/**
 * The area's metric for this connection: `{name, target, path, reading, every, now, recent}`, or `{name, target,
 * missing: true}` when no metric note it can see has that name. `now` and each of `recent` are words.
 */
export async function metricReading(store, scope, rules, overrides, entries, dataFolder, line, at = Date.now()) {
  const metric = metricOfLine(line);
  if (metric === null) return null;
  const note = dataFolder ? await metricNote(store, entries, dataFolder, metric.name) : null;
  if (note === null) return { ...metric, missing: true };
  const worked = await workMetric(store, scope, rules, overrides, note, dataFolder, { at });
  const { parsed, every, format, empty } = worked;
  if (!parsed.ok) return { ...metric, path: note.path, every, now: `can't be worked out (${parsed.error?.message ?? "the formula can't be read"})`, recent: [] };
  const recent = worked.series.slice(0, -1).map((period) => `${period.from.slice(0, 10)}: ${said(period, format, empty)}`);
  return { ...metric, path: note.path, every, reading: plainReading(parsed.ast, every), now: said(worked.latest, format, empty), recent };
}

/** The lines a brief or `orient { area }` says for one reading. */
export function readingLines(reading, { indent = "" } = {}) {
  if (reading === null) return [`${indent}- Metric: none set`];
  const head = `${indent}- Metric: ${reading.name}${reading.target ? ` · target ${reading.target}` : " (no target set)"}`;
  if (reading.missing) return [head, `${indent}  - No metric note this connection can see is called "${reading.name}": its definition is a note in the data folder's metrics/.`];
  const lines = [head, `${indent}  - Now (this ${reading.every}): ${reading.now}`, `${indent}  - Defined in ${reading.path}${reading.reading ? `: ${reading.reading}` : ""}`];
  if (reading.recent?.length) lines.push(`${indent}  - Before: ${reading.recent.join(", ")}`);
  return lines;
}
