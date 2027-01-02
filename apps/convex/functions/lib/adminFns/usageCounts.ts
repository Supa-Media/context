/**
 * The product's own counters, read back from Analytics Engine, where the gateway writes them
 * (`apps/mcp/src/usage/points.js`: `usage_counts` and `usage_people`; since 2027-01-02, SUPA-93).
 *
 * Days before that are rows in Convex (`usageDaily`, `usageActiveDaily`, `usagePeopleDaily`), which nothing writes any
 * more. Every reader adds the two: the longest window is 90 days, so the rows are read by nobody from 2027-04-02.
 *
 * A deployment with no analytics token (self-hosting, a preview) is answered `null` and shows its rows alone. One that
 * has a token and is refused is an error, never a run of zeroes.
 */

import { FAMILY_COUNTERS, USAGE_COLUMNS, WORKSPACE_COUNTERS } from "@context/shared/src/usageMetrics.cjs";
import { dayKey, USAGE_METRICS } from "../usage";
import { sql, type Fetcher, type Row, type TexStatsEnv } from "./texStats";

const ACCOUNT_ID = /^[0-9a-f]{32}$/;
/** A workspace id as the gateway writes one: nothing that could end a quoted word. */
const WORKSPACE = /^[a-zA-Z0-9_-]{1,128}$/;
const PERSON = /^[0-9a-f]{16}$/;
const METRICS: ReadonlySet<string> = new Set(USAGE_METRICS);
/** A counter's column, by its place in the point (`USAGE_COLUMNS`), each row standing for `_sample_interval` of them. */
const sumOf = (name: (typeof USAGE_COLUMNS)[number]) => `sum(_sample_interval * double${USAGE_COLUMNS.indexOf(name) + 1})`;
const sums = (names: readonly (typeof USAGE_COLUMNS)[number][]) => names.map((name, i) => `${sumOf(name)} AS n${i}`).join(", ");
const DAY = "toStartOfInterval(timestamp, INTERVAL '1' DAY)";
/** The most rows one read takes. A read that fills it is said to be cut, or refused where a figure would be wrong. */
export const COUNT_ROWS = 50_000;
/** The most workspaces handed to one query, which looks each one up (Convex takes at most 8,192 in a list). */
export const MOST_WORKSPACES = 4_000;

export function usageEnv(): TexStatsEnv {
  return {
    CLOUDFLARE_ANALYTICS_TOKEN: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
    CLOUDFLARE_ANALYTICS_ACCOUNT_ID: process.env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID,
    APP_ENV: process.env.APP_ENV,
  };
}

/** Rows of one query, or null where this deployment has no analytics to ask. Throws where it was refused. */
export async function ask(env: TexStatsEnv, dataset: "usage_counts" | "usage_people" | "app_vitals", query: (table: string) => string, fetchImpl: Fetcher): Promise<Row[] | null> {
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID?.trim();
  if (!token || !accountId || !ACCOUNT_ID.test(accountId)) return null;
  const rows = await sql(fetchImpl, token, accountId, query(env.APP_ENV?.trim().toLowerCase() === "staging" ? `${dataset}_staging` : dataset));
  if (typeof rows === "string") throw new Error(`The usage counts could not be read: ${rows}`);
  return rows;
}

const from = (day: string) => `timestamp >= toDateTime(${Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000)})`;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const dayOf = (value: unknown): string => text(value).slice(0, 10);
const whole = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
const named = (ids: readonly string[]): string => ids.filter((id) => WORKSPACE.test(id)).map((id) => `'${id}'`).join(", ");

export interface UsageCounts {
  /** `metric` and `day` to a count. */
  counts: { metric: string; day: string; count: number }[];
  /** How many workspaces were active each day. */
  active: { day: string; count: number }[];
  /** Every workspace active in the window. */
  workspaces: string[];
}

/**
 * Every counter since `firstDay`, less the workspaces in `leftOut`, with the totals by client family over `paying` alone.
 * The workspaces active in the window are read first, so a query names only those of the two lists that have a count.
 */
export async function usageCounts(
  env: TexStatsEnv,
  { firstDay, leftOut, paying }: { firstDay: string; leftOut: ReadonlySet<string>; paying: ReadonlySet<string> },
  fetchImpl: Fetcher = globalThis.fetch,
): Promise<UsageCounts | null> {
  const seen = await ask(env, "usage_counts", (table) => `SELECT index1 AS workspace FROM ${table} WHERE ${from(firstDay)} GROUP BY workspace LIMIT ${COUNT_ROWS} FORMAT JSON`, fetchImpl);
  if (seen === null) return null;
  // Cut, it would leave test workspaces in: no figure rather than a wrong one.
  if (seen.length >= COUNT_ROWS) throw new Error("The usage counts could not be read: too many workspaces for one read");
  const all = seen.map((row) => text(row.workspace)).filter((id) => WORKSPACE.test(id));
  const workspaces = all.filter((id) => !leftOut.has(id));
  if (workspaces.length === 0) return { counts: [], active: [], workspaces };
  const out = named(all.filter((id) => leftOut.has(id)));
  const premium = named(workspaces.filter((id) => paying.has(id)));
  const where = `${from(firstDay)}${out === "" ? "" : ` AND index1 NOT IN (${out})`}`;
  const [totals, families] = await Promise.all([
    ask(env, "usage_counts", (table) => `SELECT ${DAY} AS day, count(DISTINCT index1) AS active, ${sums(WORKSPACE_COUNTERS)} FROM ${table} WHERE ${where} GROUP BY day LIMIT ${COUNT_ROWS} FORMAT JSON`, fetchImpl),
    premium === "" ? [] : ask(env, "usage_counts", (table) => `SELECT blob1 AS family, ${DAY} AS day, ${sums(FAMILY_COUNTERS)} FROM ${table} WHERE ${from(firstDay)} AND index1 IN (${premium}) GROUP BY family, day LIMIT ${COUNT_ROWS} FORMAT JSON`, fetchImpl),
  ]);
  const counts = [
    ...(totals ?? []).flatMap((row) => WORKSPACE_COUNTERS.map((name, i) => ({ metric: name as string, day: dayOf(row.day), count: whole(row[`n${i}`]) }))),
    ...(families ?? []).flatMap((row) => FAMILY_COUNTERS.map((name, i) => ({ metric: `${name}.${text(row.family)}`, day: dayOf(row.day), count: whole(row[`n${i}`]) }))),
  ];
  return {
    counts: counts.filter(({ metric, count }) => count > 0 && METRICS.has(metric)),
    active: (totals ?? []).map((row) => ({ day: dayOf(row.day), count: whole(row.active) })),
    workspaces,
  };
}

/** Each workspace's active days since `firstDay`, with the tool calls AI clients made there. */
export type WorkspaceDays = { workspaceId: string; days: { day: string; calls: number }[] }[];

export async function workspaceDays(env: TexStatsEnv, firstDay: string, fetchImpl: Fetcher = globalThis.fetch): Promise<{ workspaces: WorkspaceDays; cut: boolean }> {
  const rows = (await ask(env, "usage_counts", (table) => `SELECT index1 AS workspace, ${DAY} AS day, ${sumOf("mcp.tool_call")} AS calls FROM ${table} WHERE ${from(firstDay)} GROUP BY workspace, day LIMIT ${COUNT_ROWS} FORMAT JSON`, fetchImpl)) ?? [];
  const byWorkspace = new Map<string, { day: string; calls: number }[]>();
  for (const row of rows) {
    const workspaceId = text(row.workspace);
    if (!WORKSPACE.test(workspaceId)) continue;
    const days = byWorkspace.get(workspaceId) ?? [];
    days.push({ day: dayOf(row.day), calls: whole(row.calls) });
    byWorkspace.set(workspaceId, days);
  }
  const workspaces = [...byWorkspace].map(([workspaceId, days]) => ({ workspaceId, days }));
  return { workspaces: workspaces.slice(0, MOST_WORKSPACES), cut: rows.length >= COUNT_ROWS || workspaces.length > MOST_WORKSPACES };
}

export type PersonDay = { day: string; person: string; wrote: boolean; called: boolean };

/**
 * Who was active each day since `firstDay`, by usage id, joined with `held` (the rows from before). Oldest day first.
 * `held` may still be on its way, so the two reads run side by side.
 */
export async function personDays(
  env: TexStatsEnv,
  firstDay: string,
  held: readonly PersonDay[] | Promise<readonly PersonDay[]>,
  most: number,
  fetchImpl: Fetcher = globalThis.fetch,
): Promise<{ activity: PersonDay[]; cut: boolean }> {
  const rows = (await ask(env, "usage_people", (table) => `SELECT index1 AS person, blob1 AS kind, ${DAY} AS day FROM ${table} WHERE ${from(firstDay)} GROUP BY person, kind, day ORDER BY day LIMIT ${COUNT_ROWS} FORMAT JSON`, fetchImpl)) ?? [];
  const joined = new Map((await held).map((row) => [`${row.day} ${row.person}`, { ...row }]));
  for (const row of rows) {
    const person = text(row.person);
    const day = dayOf(row.day);
    if (!PERSON.test(person) || (row.kind !== "wrote" && row.kind !== "called")) continue;
    const key = `${day} ${person}`;
    const entry = joined.get(key) ?? { day, person, wrote: false, called: false };
    entry[row.kind] = true;
    joined.set(key, entry);
  }
  const activity = [...joined.values()].sort((a, b) => a.day.localeCompare(b.day));
  return { activity: activity.slice(0, most), cut: rows.length >= COUNT_ROWS || activity.length > most };
}

/** The first day a read since `since` covers. */
export const firstDayOf = (since: number): string => dayKey(since);
