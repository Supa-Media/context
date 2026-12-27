/**
 * What each project's bot runs used on the workspace's own computers, a day at a time (Seyi, 2026-12-27;
 * docs/decisions/observability/project-cost.md). Whoever starts a run says which projects it is for; the run's row
 * keeps them, and each model answer's tokens are added here as the gateway counts them (`botSpend.js`).
 *
 * - A run for several projects has its tokens shared evenly between them, so a day's rows add up to what was used. It is
 *   counted as a run of each.
 * - `part` is `turn` for a bot's own turn, which reads mail and decides, and `helper` for the work it started. Work that
 *   names no project is under the empty name, never guessed.
 *
 * It keeps project names, days and counts, and decides nothing: a bot that names the wrong project only miscounts it.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";

const { spendDay } = botRunner;

/** The most projects one run is shared between. */
export const MAX_PROJECTS = 5;
export const PROJECT_DAYS_KEPT = 35;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A project folder's name, or its id (`SUPA-12`). */
const PROJECT = /^(?:[a-z0-9][a-z0-9-]{0,79}|[A-Z][A-Z0-9-]{0,39}-[1-9][0-9]{0,5})$/;
const COUNTS = ["fresh", "cacheWrite", "cacheRead", "output"];
/** No one answer uses this many; a bigger number is a mistake. */
const MAX_TOKENS = 1_000_000_000;

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_project_use (day TEXT NOT NULL, project TEXT NOT NULL, part TEXT NOT NULL, runs INTEGER NOT NULL DEFAULT 0, answers REAL NOT NULL DEFAULT 0, fresh REAL NOT NULL DEFAULT 0, cache_write REAL NOT NULL DEFAULT 0, cache_read REAL NOT NULL DEFAULT 0, output REAL NOT NULL DEFAULT 0, micro_usd REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, project, part)) WITHOUT ROWID";

/** The projects a start names, each once, with anything that isn't one left out: a bad name never refuses the run. */
export const projectsOf = (value) => (Array.isArray(value) ? [...new Set(value.filter((each) => typeof each === "string" && PROJECT.test(each)))].slice(0, MAX_PROJECTS) : []);

const partOf = (run) => (run.kind !== "helper" || (run.turn !== undefined && run.turn !== null) ? "turn" : "helper");
/** What a run's row says of what it is for: `{projects, part}`. */
export const usedFor = (run) => ({ projects: projectsOf(run.projects), part: partOf(run) });

/** Whether `use` is what one answer used, as `addUse` takes it. */
export const isUse = (use) => use !== null && typeof use === "object" && Array.isArray(use.projects) && ["turn", "helper"].includes(use.part) && COUNTS.every((name) => Number.isSafeInteger(use[name]) && use[name] >= 0 && use[name] <= MAX_TOKENS);

function add(sql, now, { projects, part }, { runs = 0, answers = 0, microUsd = 0, ...tokens }) {
  sql.exec(SCHEMA);
  const named = projectsOf(projects);
  const shares = named.length === 0 ? [""] : named;
  const share = (value) => (value ?? 0) / shares.length;
  for (const project of shares) {
    sql.exec(
      "INSERT INTO ws_project_use (day, project, part, runs, answers, fresh, cache_write, cache_read, output, micro_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (day, project, part) DO UPDATE SET runs = runs + excluded.runs, answers = answers + excluded.answers, fresh = fresh + excluded.fresh, cache_write = cache_write + excluded.cache_write, cache_read = cache_read + excluded.cache_read, output = output + excluded.output, micro_usd = micro_usd + excluded.micro_usd",
      spendDay(now), project, part, runs, share(answers), ...COUNTS.map((name) => share(tokens[name])), share(microUsd),
    );
  }
}

/** A run started. */
export function addRun(sql, run, now) {
  add(sql, now, usedFor(run), { runs: 1 });
  sql.exec("DELETE FROM ws_project_use WHERE day < ?", spendDay(now - PROJECT_DAYS_KEPT * DAY_MS));
}

/** One model answer of a run: its tokens, and what they cost at list price. */
export const addUse = (sql, { projects, part, ...tokens }, microUsd, now) => add(sql, now, { projects, part }, { ...tokens, answers: 1, microUsd });

/** Each day's rows, oldest first. */
export function projectDays(sql) {
  sql.exec(SCHEMA);
  // full-scan-ok: 35 days kept, one or two rows a project a day, read once an hour.
  return sql.exec("SELECT * FROM ws_project_use ORDER BY day, project, part").toArray().map((row) => ({
    day: row.day, project: row.project, part: row.part, runs: Number(row.runs), answers: Math.round(row.answers),
    fresh: Math.round(row.fresh + row.cache_write), cached: Math.round(row.cache_read), output: Math.round(row.output), usd: Math.round(row.micro_usd / 1e4) / 100,
  }));
}
