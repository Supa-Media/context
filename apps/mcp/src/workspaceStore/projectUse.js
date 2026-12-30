/**
 * What each project's bot runs used, on the workspace's own computers or in the cloud box, a day at a time (Seyi, 2026-12-27;
 * docs/decisions/observability/project-cost.md). Whoever starts a run says which projects it is for; the run's row
 * keeps them, and each model answer's tokens are added here as the gateway counts them (`botSpend.js`).
 *
 * - A run for several projects has its tokens shared evenly between them, so a day's rows add up to what was used. It is
 *   counted as a run of each.
 * - A project is kept by its id, looked up as a run starts or as a box's answer is counted, so it goes on under one row when its folder is renamed,
 *   moved or archived. A folder with no id in it is `UNNUMBERED`.
 * - `helper` is the work a bot started, and that alone is what a project cost. `turn` is a bot's own turn, which reads mail
 *   and decides: it is the bot's cost and no project's (Seyi, 2026-12-27), kept under the id of the bot's card whatever
 *   it names. A helper that names no project is under the empty name, never guessed.
 *
 * It keeps project names, days and counts, and decides nothing: a bot that names the wrong project only miscounts it.
 */

import { hasTable } from "./hasTable.js";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";

const { spendDay } = botRunner;

/** The most projects one run is shared between. */
export const MAX_PROJECTS = 5;
export const PROJECT_DAYS_KEPT = 35;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A project's id (`SUPA-12`), and its folder's name. */
const ID = /^[A-Z][A-Z0-9-]{0,39}-[1-9][0-9]{0,5}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** What a bot's own turns are kept under, before the id of its card. */
export const BOT = "bot:";
/** Named, but by a folder with no id of the workspace's, or that is not there. */
export const UNNUMBERED = "?";
const COUNTS = ["fresh", "cacheWrite", "cacheRead", "output"];
/** No one answer uses this many; a bigger number is a mistake. */
const MAX_TOKENS = 1_000_000_000;

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_project_use (day TEXT NOT NULL, project TEXT NOT NULL, part TEXT NOT NULL, runs INTEGER NOT NULL DEFAULT 0, answers REAL NOT NULL DEFAULT 0, fresh REAL NOT NULL DEFAULT 0, cache_write REAL NOT NULL DEFAULT 0, cache_read REAL NOT NULL DEFAULT 0, output REAL NOT NULL DEFAULT 0, micro_usd REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, project, part)) WITHOUT ROWID";

const HOUR = 3600000;
const HOURS = "CREATE TABLE IF NOT EXISTS ws_project_use_hours (hour INTEGER PRIMARY KEY, fresh INTEGER NOT NULL, cached INTEGER NOT NULL)";

/** One count per answer before any project split. UTC hour starts distinguish the two fall-back hours. */
function countInput(sql, now, tokens) {
  const hour = Math.floor(now / HOUR) * HOUR;
  sql.exec(HOURS);
  sql.exec("INSERT INTO ws_project_use_hours (hour, fresh, cached) VALUES (?, ?, ?) ON CONFLICT (hour) DO UPDATE SET fresh = fresh + excluded.fresh, cached = cached + excluded.cached",
    hour, tokens.fresh + tokens.cacheWrite, tokens.cacheRead);
  sql.exec("DELETE FROM ws_project_use_hours WHERE hour < ?", hour - PROJECT_DAYS_KEPT * DAY_MS);
}

export function cacheHours(sql) {
  try {
    if (!hasTable(sql, "ws_project_use_hours")) return [];
    // full-scan-ok: at most 35 days of hourly totals, read by the hourly server sync.
    return sql.exec("SELECT hour, fresh, cached FROM ws_project_use_hours ORDER BY hour").toArray();
  } catch {
    // The sync can still publish daily project counts and report the hourly sheet as unavailable.
    return null;
  }
}

const once = (values) => [...new Set(values)].slice(0, MAX_PROJECTS);
/** The ids kept on a run's row, or sent with a count. */
const idsOf = (value) => (Array.isArray(value) ? once(value.filter((each) => each === UNNUMBERED || (typeof each === "string" && ID.test(each)))) : []);

/**
 * The ids of the projects a start names by id or by folder, each once, with anything else left out: a bad name never
 * refuses the run. `facts` are the object's own; nobody is answered with what it finds here.
 */
export function projectsOf(facts, value) {
  const named = Array.isArray(value) ? once(value.filter((each) => typeof each === "string" && (ID.test(each) || SLUG.test(each)))) : [];
  const slugs = named.filter((each) => !ID.test(each));
  if (slugs.length === 0) return named;
  const all = () => true;
  const root = facts.jobs({}, null, all)?.jobs?.projects ?? "projects";
  const pages = new Map(slugs.flatMap((slug) => ["", "archive/"].flatMap((at) => ["", "backlog/"].map((in_) => [`${at}${root}/${in_}${slug}/about.md`, slug]))));
  const ids = new Map();
  for (const { path, id } of facts.projectRowsFor({ paths: [...pages.keys()] }, all) ?? []) if (ID.test(id ?? "")) ids.set(pages.get(path), id);
  return once(named.map((each) => (ID.test(each) ? each : (ids.get(each) ?? UNNUMBERED))));
}

const partOf = (run) => (run.kind !== "helper" || (run.turn !== undefined && run.turn !== null) ? "turn" : "helper");
/** What a run's row says of what it is for: `{projects, part}`. */
export const usedFor = (run) => ({ projects: idsOf(run.projects), part: partOf(run) });

/** Whether `use` is what one answer used, as `addUse` takes it. */
export const isUse = (use) => use !== null && typeof use === "object" && Array.isArray(use.projects) && ["turn", "helper"].includes(use.part) && COUNTS.every((name) => Number.isSafeInteger(use[name]) && use[name] >= 0 && use[name] <= MAX_TOKENS);

function add(sql, now, { projects, part }, bot, { runs = 0, answers = 0, microUsd = 0, ...tokens }) {
  sql.exec(SCHEMA);
  const named = part === "turn" ? (bot === null ? [] : [`${BOT}${bot}`]) : idsOf(projects);
  const shares = named.length === 0 ? [""] : named;
  const share = (value) => (value ?? 0) / shares.length;
  for (const project of shares) {
    sql.exec(
      "INSERT INTO ws_project_use (day, project, part, runs, answers, fresh, cache_write, cache_read, output, micro_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (day, project, part) DO UPDATE SET runs = runs + excluded.runs, answers = answers + excluded.answers, fresh = fresh + excluded.fresh, cache_write = cache_write + excluded.cache_write, cache_read = cache_read + excluded.cache_read, output = output + excluded.output, micro_usd = micro_usd + excluded.micro_usd",
      spendDay(now), project, part, runs, share(answers), ...COUNTS.map((name) => share(tokens[name])), share(microUsd),
    );
  }
  // Reporting must never hold up a receipt or change what the project was charged.
  if (answers) {
    try {
      countInput(sql, now, tokens);
    } catch {
      console.warn(JSON.stringify({ event: "cache_hour_uncounted" }));
    }
  }
}

/** A run of `bot` (its card's id, or null when it isn't known) started. */
export function addRun(sql, run, now, bot = null) {
  add(sql, now, usedFor(run), bot, { runs: 1 });
  sql.exec("DELETE FROM ws_project_use WHERE day < ?", spendDay(now - PROJECT_DAYS_KEPT * DAY_MS));
}

/** One model answer of a run of `bot`: its tokens, and what they cost at list price. */
export const addUse = (sql, { projects, part, ...tokens }, microUsd, now, bot = null) => add(sql, now, { projects, part }, bot, { ...tokens, answers: 1, microUsd });

/** Each day's rows, oldest first. */
export function projectDays(sql) {
  sql.exec(SCHEMA);
  // full-scan-ok: 35 days kept, one or two rows a project a day, read once an hour.
  return sql.exec("SELECT * FROM ws_project_use ORDER BY day, project, part").toArray().map((row) => ({
    day: row.day, project: row.project, part: row.part, runs: Number(row.runs), answers: Math.round(row.answers),
    fresh: Math.round(row.fresh + row.cache_write), cached: Math.round(row.cache_read), output: Math.round(row.output), usd: Math.round(row.micro_usd / 1e4) / 100,
  }));
}
