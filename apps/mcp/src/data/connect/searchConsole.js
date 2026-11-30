/**
 * Google Search Console, connected by an owner signing in with Google once, read-only
 * (`docs/decisions/data-and-metrics/search-console.md`).
 *
 * The OAuth client is the deployment's own data client (`GOOGLE_DATA_CLIENT_ID`, `GOOGLE_DATA_CLIENT_SECRET`), kept
 * apart from the control plane's Google clients for Gmail and Calendar, so this scope never joins their consent
 * screen or their verification. Without both, connecting answers 501.
 *
 * - **Sign-in, bound to the owner who asked**, through the shared `oauth_start` and `oauth_finish` ops
 *   (`connect/route.js`, `oauthState.js`): the state is signed for this workspace, this person, this source and this
 *   app. Google sends the owner back to the app's `/data/google/callback` with a one-time code; the gateway checks
 *   the state against the owner's own session before the workspace's sync object trades the code. Search Console is
 *   `oauthOnly`: a plain `connect` with a pasted code is refused.
 * - **Only `webmasters.readonly`.** A grant whose scopes hold anything else (the full `webmasters` scope can add and
 *   remove sites) is refused at connect and stops the source on a run. Nothing here asks for the person's email.
 * - **What is kept** is the refresh token and the sites it read at connect (at most `MAX_SITES`), sealed in the sync
 *   object. Every run mints its own hour-long access token from it. A grant the person removed at Google stops the
 *   source. Disconnect forgets it without calling Google's revoke, which would also end the same Google account's
 *   connection to any other workspace on this client.
 *
 * Three sheets, one row per site and day (and query, or page):
 * - `days.csv`: clicks, impressions, CTR and average position for the whole site, the 400 kept days.
 * - `queries.csv` and `pages.csv`: the day's top `PER_DAY` queries (or pages) by clicks, plus one `(other)` row
 *   holding the rest of the day's clicks and impressions, so `sum(...clicks)` over a period still adds up to the
 *   site's. Kept 90 days, so three sites fit a sheet.
 *
 * A run reads the last `RECENT_DAYS` again (Google finalises a day two or three days late), and fills up to
 * `BACKFILL_DAYS` older days the query and page sheets still lack, newest first, only days `days.csv` says had
 * impressions, so a quiet site's history ends rather than being asked for every hour.
 */

import { appJson } from "./appFetch.js";

const NAME = "Google Search Console";
export const SEARCH_CONSOLE_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
export const SEARCH_CONSOLE_API = "https://searchconsole.googleapis.com/webmasters/v3";
/** Scopes Google may add to any grant that read nothing of the person's sites. */
const HARMLESS = new Set(["openid", "email", "profile", "https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/userinfo.profile"]);
const CODE = /^[A-Za-z0-9/_.-]{10,256}$/;
const DAY_MS = 86_400_000;
export const MAX_SITES = 3;
export const PER_DAY = 100;
export const RECENT_DAYS = 4;
export const BACKFILL_DAYS = 7;
export const DETAIL_KEEP_DAYS = 90;
export const OTHER = "(other)";
/** A site as Search Console names it: a URL-prefix property or a domain property. */
const SITE = /^(https?:\/\/[A-Za-z0-9.-]{1,253}(:[0-9]{1,5})?\/[^\s]{0,200}|sc-domain:[A-Za-z0-9.-]{1,253})$/;
/** The permission levels that read a site's data; `siteUnverifiedUser` reads none. */
const READS = new Set(["siteOwner", "siteFullUser", "siteRestrictedUser"]);

const text = (name) => ({ name, type: "text" });
const number = (name) => ({ name, type: "number" });
const date = (name) => ({ name, type: "date" });
const MEASURES = Object.freeze([number("clicks"), number("impressions"), number("ctr"), number("position")]);

export const SEARCH_CONSOLE_SETS = Object.freeze([
  Object.freeze({ dataset: "days", key: "id", date: "date", columns: Object.freeze([text("id"), date("date"), text("site"), ...MEASURES]) }),
  Object.freeze({ dataset: "queries", key: "id", date: "date", keepDays: DETAIL_KEEP_DAYS, columns: Object.freeze([text("id"), date("date"), text("site"), text("query"), ...MEASURES]) }),
  Object.freeze({ dataset: "pages", key: "id", date: "date", keepDays: DETAIL_KEEP_DAYS, columns: Object.freeze([text("id"), date("date"), text("site"), text("page"), ...MEASURES]) }),
]);

export const SEARCH_CONSOLE_SOURCE = Object.freeze({
  app: "searchconsole",
  name: NAME,
  dataset: "days",
  key: "id",
  date: "date",
  columns: SEARCH_CONSOLE_SETS[0].columns,
  sets: SEARCH_CONSOLE_SETS,
});

/** The deployment's Google data client, or null when it has none (a self-hosted install without one). */
export function googleDataClientOf(env) {
  const id = String(env?.GOOGLE_DATA_CLIENT_ID ?? "").trim();
  const secret = String(env?.GOOGLE_DATA_CLIENT_SECRET ?? "").trim();
  if (!/^[A-Za-z0-9._-]{8,200}$/.test(id) || secret.length < 8 || secret.length > 200) return null;
  return { id, secret };
}

/** Where Google sends the owner back, on this deployment's app; null without an https origin. */
export function googleCallbackUrl(env) {
  const origin = typeof env?.APP_ORIGIN === "string" ? env.APP_ORIGIN.replace(/\/+$/, "") : "";
  return /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/.test(origin) ? `${origin}/data/google/callback` : null;
}

/** Google's consent page for the data client, read-only Search Console only, asking for a refresh token; null without a return address. */
export function googleConsentUrl(client, state, env) {
  const redirect = googleCallbackUrl(env);
  if (client === null || redirect === null) return null;
  const query = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirect,
    response_type: "code",
    scope: SEARCH_CONSOLE_SCOPE,
    access_type: "offline",
    // Asked every time, so a reconnect is handed a refresh token too.
    prompt: "consent",
    state,
  });
  return `${AUTHORIZE}?${query}`;
}

/** Why a grant's scopes won't do, or null. */
export function scopeProblem(scope) {
  const scopes = String(scope ?? "").split(/\s+/).filter(Boolean);
  if (!scopes.includes(SEARCH_CONSOLE_SCOPE)) return "Google didn't grant read access to Search Console; connect again and allow it";
  if (scopes.some((one) => one !== SEARCH_CONSOLE_SCOPE && !HARMLESS.has(one))) return "Google granted more than read-only Search Console access; Context only connects read-only";
  return null;
}

async function tokenCall(fetcher, form) {
  const answered = await appJson(fetcher, GOOGLE_TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(form).toString() }, NAME);
  if (answered.ok) return answered;
  // Google answers a spent code or a removed grant with 400 invalid_grant: that sign-in is over.
  return { ...answered, refused: answered.status === 400 || answered.status === 401 || answered.status === 403 };
}

/** An hour-long access token from the kept refresh token: `{ok, token}` or `{ok: false, refused, said}`. */
async function accessOf(kept, fetcher, env) {
  const client = googleDataClientOf(env);
  if (client === null) return { ok: false, refused: false, said: "This deployment has no Google data client set up" };
  const got = await tokenCall(fetcher, { grant_type: "refresh_token", refresh_token: kept.refresh, client_id: client.id, client_secret: client.secret });
  if (!got.ok) return { ok: false, refused: got.refused, said: got.refused ? "Google ended Context's access to Search Console" : got.said };
  const token = got.body?.access_token;
  if (typeof token !== "string" || token === "" || token.length > 4096) return { ok: false, refused: true, said: "Google didn't hand back a token" };
  if (typeof got.body.scope === "string") {
    const problem = scopeProblem(got.body.scope);
    if (problem !== null) return { ok: false, refused: true, said: problem };
  }
  return { ok: true, token };
}

const bearer = (token) => ({ authorization: `Bearer ${token}`, accept: "application/json" });

/** The sites this sign-in can read, sorted, at most `MAX_SITES`: `{ok, sites, more}` or `{ok: false, said}`. */
export async function listSites(token, fetcher) {
  const answered = await appJson(fetcher, `${SEARCH_CONSOLE_API}/sites`, { headers: bearer(token) }, NAME);
  if (!answered.ok) return { ok: false, refused: answered.status === 401 || answered.status === 403, said: answered.said };
  const entries = Array.isArray(answered.body?.siteEntry) ? answered.body.siteEntry : [];
  const sites = [...new Set(entries.filter((one) => READS.has(one?.permissionLevel) && SITE.test(String(one?.siteUrl ?? ""))).map((one) => one.siteUrl))].sort();
  return { ok: true, sites: sites.slice(0, MAX_SITES), more: sites.length > MAX_SITES };
}

/**
 * Google's one-time code, traded and checked: read-only scope, a refresh token, and at least one site to read.
 * `{ok: true, kept: {refresh, sites}}` or `{ok: false, said}`.
 */
export async function checkSearchConsole(input, fetcher, env) {
  const client = googleDataClientOf(env);
  if (client === null) return { ok: false, said: "This deployment has no Google data client set up" };
  const redirect = googleCallbackUrl(env);
  const code = typeof input?.code === "string" ? input.code : "";
  if (redirect === null || !CODE.test(code)) return { ok: false, said: "Google's answer was incomplete; connect it again" };
  const traded = await tokenCall(fetcher, { grant_type: "authorization_code", code, redirect_uri: redirect, client_id: client.id, client_secret: client.secret });
  if (!traded.ok) return { ok: false, said: traded.refused ? "Google didn't accept that sign-in; connect it again" : traded.said };
  const problem = scopeProblem(traded.body?.scope);
  if (problem !== null) return { ok: false, said: problem };
  const refresh = traded.body?.refresh_token;
  const token = traded.body?.access_token;
  if (typeof refresh !== "string" || refresh === "" || refresh.length > 2048) return { ok: false, said: "Google didn't hand back a lasting sign-in; connect it again" };
  if (typeof token !== "string" || token === "") return { ok: false, said: "Google didn't hand back a token" };
  const listed = await listSites(token, fetcher);
  if (!listed.ok) return { ok: false, said: listed.said };
  if (listed.sites.length === 0) return { ok: false, said: "That Google account can't read any site in Search Console; sign in with an account that has a verified site" };
  return { ok: true, kept: { refresh, sites: listed.sites } };
}

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const round = (value, places) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const scale = 10 ** places;
  return String(Math.round(n * scale) / scale);
};

/** One Search Console answer row as a sheet row, or null. `keys` are the dimensions asked, `date` first. */
export function consoleRow(site, keys, row, detail) {
  const values = Array.isArray(row?.keys) ? row.keys : [];
  const day = String(values[keys.indexOf("date")] ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const out = { date: day, site, clicks: round(row.clicks, 0), impressions: round(row.impressions, 0), ctr: round(row.ctr, 4), position: round(row.position, 1) };
  if (detail === undefined) return { id: `${site}|${day}`, ...out };
  const word = String(values[keys.indexOf(detail)] ?? "").replace(/[\r\n\t]+/g, " ").slice(0, 500);
  return { id: `${site}|${day}|${word}`, ...out, [detail]: word };
}

async function query(token, site, body, fetcher) {
  const url = `${SEARCH_CONSOLE_API}/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const answered = await appJson(fetcher, url, { method: "POST", headers: { ...bearer(token), "content-type": "application/json" }, body: JSON.stringify(body) }, NAME);
  if (!answered.ok) return { ok: false, status: answered.status, refused: answered.status === 401, denied: answered.status === 403, said: answered.said };
  return { ok: true, rows: Array.isArray(answered.body?.rows) ? answered.body.rows : [] };
}

/** One day's top queries (or pages), and the rest of the day's clicks and impressions as one `(other)` row. */
async function detailDay({ token, site, day, detail, total, fetcher }) {
  const got = await query(token, site, { startDate: day, endDate: day, dimensions: [detail], rowLimit: PER_DAY, type: "web" }, fetcher);
  if (!got.ok) return got;
  const rows = got.rows.map((row) => consoleRow(site, ["date", detail], { ...row, keys: [day, ...(row.keys ?? [])] }, detail)).filter((row) => row !== null && row[detail] !== OTHER);
  const clicks = rows.reduce((sum, row) => sum + Number(row.clicks || 0), 0);
  const impressions = rows.reduce((sum, row) => sum + Number(row.impressions || 0), 0);
  const restClicks = Math.max(0, Number(total?.clicks || 0) - clicks);
  const restImpressions = Math.max(0, Number(total?.impressions || 0) - impressions);
  rows.push({ id: `${site}|${day}|${OTHER}`, date: day, site, [detail]: OTHER, clicks: String(restClicks), impressions: String(restImpressions), ctr: restImpressions > 0 ? round(restClicks / restImpressions, 4) : "", position: "" });
  return { ok: true, rows };
}

/** The days to read query and page rows for: the recent ones again, then older ones the sheet lacks, newest first. */
export function detailDays({ site, dayRows, detailRows, now }) {
  const floor = dayOf(now - DETAIL_KEEP_DAYS * DAY_MS);
  const recentFrom = dayOf(now - RECENT_DAYS * DAY_MS);
  const had = new Set((detailRows ?? []).filter((row) => row?.site === site).map((row) => String(row.date ?? "").slice(0, 10)));
  const active = (dayRows ?? []).filter((row) => row?.site === site && Number(row.impressions) > 0).map((row) => String(row.date).slice(0, 10)).filter((day) => day >= floor);
  const recent = [...new Set(active.filter((day) => day >= recentFrom))];
  const missing = [...new Set(active.filter((day) => day < recentFrom && !had.has(day)))].sort().reverse().slice(0, BACKFILL_DAYS);
  return { days: [...recent, ...missing], more: active.filter((day) => day < recentFrom && !had.has(day)).length > missing.length };
}

/**
 * One run's reading: `{ok: true, sets: {days, queries, pages}, said?}` or `{ok: false, said, refused}`. A site the
 * account can no longer read is left out, and the run says so, so the others still land.
 */
export async function readSearchConsole({ kept, sheets = {}, now, keepDays, fetcher, env }) {
  const sites = Array.isArray(kept?.sites) ? kept.sites.filter((site) => SITE.test(String(site))).slice(0, MAX_SITES) : [];
  if (typeof kept?.refresh !== "string" || sites.length === 0) return { ok: false, refused: true, said: "Search Console's connection can't be read any more" };
  const minted = await accessOf(kept, fetcher, env);
  if (!minted.ok) return minted;
  const out = { days: { rows: [], more: false }, queries: { rows: [], more: false }, pages: { rows: [], more: false } };
  const lost = [];
  const today = dayOf(now);
  for (const site of sites) {
    const keptDays = (sheets.days ?? []).filter((row) => row?.site === site).map((row) => String(row.date).slice(0, 10)).sort();
    const from = keptDays.length > 0 ? dayOf(Math.max(Date.parse(keptDays.at(-1)) - RECENT_DAYS * DAY_MS, now - keepDays * DAY_MS)) : dayOf(now - keepDays * DAY_MS);
    const daily = await query(minted.token, site, { startDate: from, endDate: today, dimensions: ["date"], rowLimit: 1000, type: "web" }, fetcher);
    if (!daily.ok && daily.refused) return { ok: false, refused: true, said: "Google ended Context's access to Search Console" };
    if (!daily.ok && daily.denied) {
      lost.push(site);
      continue;
    }
    if (!daily.ok) return daily;
    const dayRows = daily.rows.map((row) => consoleRow(site, ["date"], row)).filter((row) => row !== null);
    out.days.rows.push(...dayRows);
    const byDay = new Map([...(sheets.days ?? []).filter((row) => row?.site === site), ...dayRows].map((row) => [String(row.date).slice(0, 10), row]));
    for (const detail of ["query", "page"]) {
      const set = detail === "query" ? "queries" : "pages";
      const plan = detailDays({ site, dayRows: [...byDay.values()], detailRows: sheets[set], now });
      if (plan.more) out[set].more = true;
      for (const day of plan.days) {
        const got = await detailDay({ token: minted.token, site, day, detail, total: byDay.get(day), fetcher });
        if (!got.ok) return got.refused ? { ok: false, refused: true, said: "Google ended Context's access to Search Console" } : got;
        out[set].rows.push(...got.rows);
      }
    }
  }
  if (lost.length === sites.length) return { ok: false, refused: true, said: "That Google account can't read these sites in Search Console any more" };
  return { ok: true, sets: out, ...(lost.length > 0 ? { said: `Skipped ${lost.length === 1 ? "a site" : `${lost.length} sites`} this Google account can no longer read` } : {}) };
}
