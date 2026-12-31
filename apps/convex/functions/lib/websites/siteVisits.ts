/**
 * How often a hosted site's pages were opened, read from the points the router writes as it sends them
 * (`infra/router/src/siteVisits.ts`): the site's key and name and the page's address, never who opened it.
 *
 * Read with the analytics token the staff console already uses. Without it, and whenever Cloudflare does not answer,
 * the count is `null`, which is said as "can't say" and never as nobody came.
 */

import type { Id } from "../../../_generated/dataModel";
import { sql, type Fetcher, type Row, type TexStatsEnv } from "../adminFns/texStats";
import { hashToken } from "../crypto";

const DATASET = "site_visits";
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
/** The names a site can have (`nameClaims.ts`). */
const HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** A visitor's page never waits on this, but somebody asking for a site's status does. */
const STATUS_LIMIT_MS = 2_000;
const DAY_MS = 86_400_000;
/** What an agent is told: the last 7 days beside the last 30. */
const WEEK_DAYS = 7;
const MONTH_DAYS = 30;
const TOP_PAGES = 10;
const TOP_SITES = 25;

export interface SiteVisits {
  week: number;
  month: number;
  /** The most opened pages of the last 30 days, most first. */
  pages: Array<{ address: string; week: number; month: number }>;
}
export type HostedSite = { site: string; visits: number; topPage: string };

/**
 * What a site's visits are kept under: its workspace, never its name. A name can be given up and claimed by somebody
 * else, who must not read the last site's visits, and a renamed site keeps its own. Hashed, since the router's
 * question is answered to anyone.
 */
export const siteKey = async (workspaceId: Id<"workspaces">): Promise<string> => (await hashToken(`site-visits:${workspaceId}`)).slice(0, 32);

const dataset = (env: TexStatsEnv) => (env.APP_ENV?.trim().toLowerCase() === "staging" ? `${DATASET}_staging` : DATASET);
const since = (now: number, days: number) => `toDateTime(${Math.floor((now - days * DAY_MS) / 1000)})`;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const whole = (value: unknown) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Built from fixed names, numbers and a hash only. */
const siteVisitsQuery = (table: string, key: string, now: number) =>
  `SELECT blob1 AS page, sum(_sample_interval) AS month, sum(if(timestamp >= ${since(now, WEEK_DAYS)}, _sample_interval, 0)) AS week FROM ${table} ` +
  `WHERE index1 = '${key}' AND timestamp >= ${since(now, MONTH_DAYS)} GROUP BY page ORDER BY month DESC LIMIT 1000 FORMAT JSON`;

const hostedSitesQuery = (table: string, now: number, days: number) =>
  `SELECT index1 AS site, blob3 AS name, blob1 AS page, sum(_sample_interval) AS n FROM ${table} ` +
  `WHERE timestamp >= ${since(now, days)} GROUP BY site, name, page ORDER BY n DESC LIMIT 5000 FORMAT JSON`;

async function ask(env: TexStatsEnv, query: string, fetchImpl: Fetcher): Promise<Row[] | null> {
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID?.trim();
  if (!token || !accountId || !ACCOUNT_ID.test(accountId)) return null;
  const rows = await sql(fetchImpl, token, accountId, query).catch(() => null);
  return Array.isArray(rows) ? rows : null;
}

export const visitsEnv = (): TexStatsEnv => ({
  CLOUDFLARE_ANALYTICS_TOKEN: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
  CLOUDFLARE_ANALYTICS_ACCOUNT_ID: process.env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID,
  APP_ENV: process.env.APP_ENV,
});

/** One site's visits, for its own owners and editors. */
export async function siteVisits(env: TexStatsEnv, workspaceId: Id<"workspaces">, now = Date.now(), fetchImpl: Fetcher = globalThis.fetch): Promise<SiteVisits | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), STATUS_LIMIT_MS);
  });
  const rows = await Promise.race([ask(env, siteVisitsQuery(dataset(env), await siteKey(workspaceId), now), fetchImpl), late]);
  clearTimeout(timer);
  if (rows === null) return null;
  const pages = rows.map((row) => ({ address: text(row.page), week: whole(row.week), month: whole(row.month) })).filter((row) => row.address.startsWith("/") && row.month > 0);
  const total = (of: "week" | "month") => pages.reduce((sum, row) => sum + row[of], 0);
  return { week: total("week"), month: total("month"), pages: pages.slice(0, TOP_PAGES) };
}

/** Every site opened in the window, most visited first, for the staff console. */
export async function hostedSites(env: TexStatsEnv, days: number, now = Date.now(), fetchImpl: Fetcher = globalThis.fetch): Promise<HostedSite[] | null> {
  const rows = await ask(env, hostedSitesQuery(dataset(env), now, days), fetchImpl);
  if (rows === null) return null;
  const sites = new Map<string, HostedSite>();
  // Most opened first, so a site's first row names its top page, and the name it is mostly opened by.
  for (const row of rows) {
    const [key, site] = [text(row.site), text(row.name)];
    const n = whole(row.n);
    if (key === "" || !HANDLE.test(site) || n === 0) continue;
    const held = sites.get(key);
    if (held) held.visits += n;
    else sites.set(key, { site, visits: n, topPage: text(row.page) });
  }
  return [...sites.values()].sort((a, b) => b.visits - a.visits).slice(0, TOP_SITES);
}
