/**
 * PostHog, connected by a workspace owner with a personal API key of their own (Settings → Personal API keys,
 * "Query Read", and "Insight Read" for picked insights), the project it reads and the cloud it lives in (US or EU).
 * Every call goes to `us.posthog.com` or `eu.posthog.com`, bound at connect beside the key, so editing the source's
 * about.md never points it anywhere else, and a self-hosted address is never called.
 *
 * Context only reads. Every call is a HogQL `SELECT` sent to the query endpoint, or a GET of a saved insight; the key
 * is never used for anything else. PostHog does not let a key read its own scopes, so the form asks for read scopes
 * and this file never sends a call that could change anything. A project key (`phc_…`, the public one in the
 * website snippet) is refused: it can only send events.
 *
 * Four sheets, by UTC day:
 * - `events.csv`: each day's events by name (the 200 most frequent a day): how many, and how many people sent them.
 * - `pageviews.csv`: each day's `$pageview`s by host and path (the 200 most viewed a day): views and people.
 * - `people.csv`: one row a day for each person active that day, by a short hash of the project and PostHog's person
 *   id, with their events and pageviews, so `count(distinct posthog/people.person)` counts unique users over any
 *   period without a name, email or PostHog id in a sheet everyone in the folder reads. Kept 90 days.
 * - `insights.csv`: the saved insights the source's about.md names (`insights: <short id>, …`, from each insight's
 *   address), as PostHog last worked them out: a trend's value per day and series, a funnel's count per step on the
 *   day it was read.
 *
 * A new sheet reads the last 90 days, a month a query; later runs read from two days before the newest day kept.
 */

import { appJson } from "./appFetch.js";

const NAME = "PostHog";
export const POSTHOG_HOSTS = Object.freeze({ us: "us.posthog.com", eu: "eu.posthog.com" });
const PERSONAL_KEY = /^phx_[A-Za-z0-9]{20,120}$/;
const PROJECT_KEY = /^phc_/;
const PROJECT_ID = /^[0-9]{1,12}$/;
const INSIGHT = /^[A-Za-z0-9]{6,16}$/;
const DAY_MS = 86_400_000;
/** How far back a new sheet reads, and how many days one query covers. */
export const POSTHOG_FIRST_DAYS = 90;
const CHUNK_DAYS = 30;
/** A later run reads again from this many days before the newest day kept: late events still arrive. */
const OVERLAP_DAYS = 2;
/** A HogQL answer holds at most this many rows (PostHog allows 50,000 with an explicit LIMIT). */
export const POSTHOG_ROWS = 50_000;
/** The most rows a day keeps in events.csv and pageviews.csv, most frequent first. */
export const POSTHOG_TOP = 200;
/** The most insights one source reads. */
export const POSTHOG_MAX_INSIGHTS = 10;
const PEOPLE_KEEP_DAYS = 90;

const text = (name) => ({ name, type: "text" });
const number = (name) => ({ name, type: "number" });
const date = (name) => ({ name, type: "date" });

export const POSTHOG_SETS = Object.freeze([
  Object.freeze({ dataset: "events", key: "id", date: "date", columns: Object.freeze([text("id"), date("date"), text("event"), number("count"), number("people")]) }),
  Object.freeze({ dataset: "pageviews", key: "id", date: "date", columns: Object.freeze([text("id"), date("date"), text("host"), text("path"), number("views"), number("people")]) }),
  Object.freeze({ dataset: "people", key: "id", date: "date", keepDays: PEOPLE_KEEP_DAYS, columns: Object.freeze([text("id"), date("date"), text("person"), number("events"), number("pageviews")]) }),
  Object.freeze({ dataset: "insights", key: "id", date: "date", columns: Object.freeze([text("id"), date("date"), text("insight"), text("name"), text("kind"), text("series"), number("step"), number("value")]) }),
]);

export const POSTHOG_SOURCE = Object.freeze({ app: "posthog", name: NAME, dataset: "events", key: "id", date: "date", columns: POSTHOG_SETS[0].columns, sets: POSTHOG_SETS });

/**
 * The project as an owner may write it: `12345` (US), `eu/12345`, `eu:12345`, or the project's address
 * (`https://eu.posthog.com/project/12345/…`). `{host, project}` or null; any other host is null.
 */
export function projectOf(input) {
  const word = String(input ?? "").trim().toLowerCase();
  if (word === "") return null;
  const url = /^https?:\/\/([a-z0-9.-]+)\/project\/([0-9]{1,12})(?:[/?#].*)?$/.exec(word);
  if (url) {
    const region = Object.keys(POSTHOG_HOSTS).find((one) => POSTHOG_HOSTS[one] === url[1] || `app.${one}.posthog.com` === url[1]);
    return region ? { host: POSTHOG_HOSTS[region], project: url[2] } : null;
  }
  const pair = /^(us|eu)[/:]([0-9]{1,12})$/.exec(word);
  if (pair) return { host: POSTHOG_HOSTS[pair[1]], project: pair[2] };
  return PROJECT_ID.test(word) ? { host: POSTHOG_HOSTS.us, project: word } : null;
}

/** The kept connection's host and project, checked again on every run, or null. */
function boundOf(kept) {
  const host = Object.values(POSTHOG_HOSTS).includes(kept?.host) ? kept.host : null;
  const project = typeof kept?.project === "string" && PROJECT_ID.test(kept.project) ? kept.project : null;
  return host && project ? { host, project } : null;
}

const headersOf = (key) => ({ authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json" });

/** One HogQL SELECT: `{ok: true, results}` or `{ok: false, refused, said}`. */
async function hogql({ host, project, key, query, fetcher }) {
  const answered = await appJson(fetcher, `https://${host}/api/projects/${project}/query/`, { method: "POST", headers: headersOf(key), body: JSON.stringify({ query: { kind: "HogQLQuery", query }, name: "context-data-sync" }) }, NAME);
  if (!answered.ok) return { ok: false, refused: answered.status === 401 || answered.status === 403 || answered.status === 404, said: answered.status === 404 ? "PostHog has no such project for that key" : answered.said };
  const results = answered.body?.results;
  if (!Array.isArray(results)) return { ok: false, refused: false, said: "PostHog didn't answer the query" };
  return { ok: true, results };
}

/**
 * What the owner pasted, checked with PostHog: `key` (a personal API key) and `account` (the project, see
 * `projectOf`). `{ok: true, kept}` or `{ok: false, said}`.
 */
export async function checkPosthogKey(input, fetcher) {
  const key = typeof input?.key === "string" ? input.key.trim() : "";
  if (PROJECT_KEY.test(key)) return { ok: false, said: "That is the project's public key, which can only send events; make a personal API key with Query Read (Settings → Personal API keys)" };
  if (!PERSONAL_KEY.test(key)) return { ok: false, said: "That isn't a PostHog personal API key (it starts phx_)" };
  const bound = projectOf(input?.account);
  if (bound === null) return { ok: false, said: "Add the project's ID, or its address from PostHog (us.posthog.com or eu.posthog.com)" };
  const tried = await hogql({ ...bound, key, query: "SELECT 1", fetcher });
  if (!tried.ok) return { ok: false, said: tried.refused ? `PostHog refused that key for project ${bound.project}; give it Query Read on this project, in the ${bound.host === POSTHOG_HOSTS.eu ? "EU" : "US"} cloud` : tried.said };
  return { ok: true, kept: { ...bound, key } };
}

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (day) => Date.parse(`${day}T00:00:00Z`);
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""));
const count = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? String(Math.round(n)) : "";
};
const clip = (value, size) => String(value ?? "").replace(/[\0\r\n]/g, " ").slice(0, size);

/** Days `[from, to)` in chunks a query each, oldest first. */
export function windowsOf(fromDay, toDay, days = CHUNK_DAYS) {
  const out = [];
  for (let at = dayMs(fromDay); at < dayMs(toDay); at += days * DAY_MS) out.push([dayOf(at), dayOf(Math.min(at + days * DAY_MS, dayMs(toDay)))]);
  return out;
}

/** A window's bounds as instants (seconds since 1970), so they mean the same whatever the project's time zone is. */
const between = (from, to) => `timestamp >= fromUnixTimestamp(${dayMs(from) / 1000}) AND timestamp < fromUnixTimestamp(${dayMs(to) / 1000})`;
/** The UTC day of an event, matching the window bounds, so no day is split across two windows. */
const DAY = "toString(toDate(toTimeZone(timestamp, 'UTC')))";

/** The HogQL each sheet asks for one window. Dates are made here from numbers, never from anything read. */
export const QUERIES = Object.freeze({
  events: (from, to) =>
    `SELECT ${DAY} AS day, event, count() AS n, count(DISTINCT person_id) AS people FROM events WHERE ${between(from, to)} GROUP BY day, event ORDER BY day ASC, n DESC LIMIT ${POSTHOG_ROWS}`,
  pageviews: (from, to) =>
    `SELECT ${DAY} AS day, toString(properties.$host) AS host, toString(properties.$pathname) AS path, count() AS n, count(DISTINCT person_id) AS people FROM events WHERE event = '$pageview' AND ${between(from, to)} GROUP BY day, host, path ORDER BY day ASC, n DESC LIMIT ${POSTHOG_ROWS}`,
  people: (from, to) =>
    `SELECT ${DAY} AS day, toString(person_id) AS person, count() AS n, countIf(event = '$pageview') AS views FROM events WHERE ${between(from, to)} GROUP BY day, person ORDER BY day ASC LIMIT ${POSTHOG_ROWS}`,
});

/**
 * A person as a sheet may say them: the first 16 hex of SHA-256 over the project and PostHog's person id. The same
 * for every day of theirs, so `count(distinct …)` counts people, and no id, name or email is written.
 */
export async function personHash(host, project, id) {
  const word = String(id ?? "").trim();
  if (word === "" || word === "null") return "";
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`context posthog person v1:${host}:${project}:${word}`)));
  return [...digest.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Keep each day's first `top` rows (answers are ordered most frequent first within a day). */
function topPerDay(rows, top) {
  const seen = new Map();
  return rows.filter((row) => {
    const n = (seen.get(row.date) ?? 0) + 1;
    seen.set(row.date, n);
    return n <= top;
  });
}

/** One HogQL answer row as a sheet row, by sheet; null for a row with no day. */
export const ROWS = Object.freeze({
  events: async ([day, event, n, people]) => (isDay(day) && String(event ?? "") !== "" ? { id: `${day}|${clip(event, 200)}`, date: day, event: clip(event, 200), count: count(n), people: count(people) } : null),
  pageviews: async ([day, host, path, n, people]) => {
    if (!isDay(day)) return null;
    const where = clip(host, 120);
    const at = clip(path, 300) || "/";
    return { id: `${day}|${where}${at}`, date: day, host: where, path: at, views: count(n), people: count(people) };
  },
  people: async ([day, person, n, views], bound) => {
    if (!isDay(day)) return null;
    const hash = await personHash(bound.host, bound.project, person);
    return hash === "" ? null : { id: `${day}|${hash}`, date: day, person: hash, events: count(n), pageviews: count(views) };
  },
});

/** One sheet's rows for days `[from, to)`: `{ok: true, rows, full}` or a failure. `full` names a window that hit the row cap. */
export async function fetchPosthogSet({ set, bound, key, from, to, fetcher }) {
  const rows = [];
  const full = [];
  const windows = windowsOf(from, to);
  while (windows.length > 0) {
    const [start, end] = windows.shift();
    const got = await hogql({ ...bound, key, query: QUERIES[set](start, end), fetcher });
    if (!got.ok) return got;
    if (got.results.length >= POSTHOG_ROWS) {
      // A month too busy for one answer is asked again a day at a time, so no day is cut short unless it alone is.
      if (dayMs(end) - dayMs(start) > DAY_MS) {
        windows.unshift(...windowsOf(start, end, 1));
        continue;
      }
      full.push(start);
    }
    for (const result of got.results) {
      const row = Array.isArray(result) ? await ROWS[set](result, bound) : null;
      if (row !== null) rows.push(row);
    }
  }
  return { ok: true, rows: set === "people" ? rows : topPerDay(rows, POSTHOG_TOP), full };
}

/** The insights an about.md names: `insights: abc123, def456` (or a list), short ids only, at most ten. */
export function insightsOf(fields) {
  const said = fields?.insights;
  const words = Array.isArray(said) ? said : String(said ?? "").replace(/^\[|\]$/g, "").split(/[\s,]+/);
  const ids = [];
  for (const raw of words) {
    const word = String(raw).trim().replace(/^["']|["']$/g, "");
    const id = /\/insights\/([A-Za-z0-9]{6,16})/.exec(word)?.[1] ?? word;
    if (INSIGHT.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, POSTHOG_MAX_INSIGHTS);
}

/**
 * A saved insight's last answer as rows: a trend (series with `days` and `data`) a row per day and series; a funnel
 * (steps with `count` and `order`) a row per step, dated `today`. Anything else is no rows.
 */
export function insightRows(short, insight, today) {
  const name = clip(insight?.name || insight?.derived_name || short, 120);
  const result = Array.isArray(insight?.result) ? insight.result : [];
  const steps = Array.isArray(result[0]) ? result[0] : result;
  const rows = [];
  if (steps.length > 0 && steps.every((one) => one && Number.isFinite(Number(one.count)) && Number.isFinite(Number(one.order)))) {
    for (const step of steps) {
      const order = Math.round(Number(step.order)) + 1;
      rows.push({ id: `${short}|${today}|${order}`, date: today, insight: short, name, kind: "funnel", series: clip(step.custom_name || step.name, 120), step: String(order), value: count(step.count) });
    }
    return rows;
  }
  result.forEach((series, index) => {
    const days = Array.isArray(series?.days) ? series.days : [];
    const data = Array.isArray(series?.data) ? series.data : [];
    const label = clip(series?.label || series?.action?.name || `series ${index + 1}`, 120);
    days.forEach((day, at) => {
      const value = Number(data[at]);
      const onDay = String(day ?? "").slice(0, 10);
      if (!isDay(onDay) || !Number.isFinite(value)) return;
      rows.push({ id: `${short}|${onDay}|${index + 1}`, date: onDay, insight: short, name, kind: "trend", series: label, step: "", value: String(Math.round(value * 1e6) / 1e6) });
    });
  });
  return rows;
}

/** The picked insights' rows: `{rows, said?}`; one PostHog won't share is left out and named. */
async function fetchInsights({ bound, key, ids, today, fetcher }) {
  const rows = [];
  const missed = [];
  for (const short of ids) {
    const answered = await appJson(fetcher, `https://${bound.host}/api/projects/${bound.project}/insights/?short_id=${encodeURIComponent(short)}`, { method: "GET", headers: headersOf(key) }, NAME);
    const insight = answered.ok && Array.isArray(answered.body?.results) ? answered.body.results[0] : null;
    if (!insight) {
      missed.push(short);
      continue;
    }
    rows.push(...insightRows(short, insight, today));
  }
  return { rows, ...(missed.length ? { said: `insight${missed.length > 1 ? "s" : ""} ${missed.join(", ")} couldn't be read (the key needs Insight Read)` } : {}) };
}

/** The newest day a sheet keeps, or null. */
function newestDay(rows) {
  let newest = null;
  for (const row of rows ?? []) {
    const day = String(row?.date ?? "").slice(0, 10);
    if (isDay(day) && (newest === null || day > newest)) newest = day;
  }
  return newest;
}

/**
 * One run's reading: `{ok: true, sets, said?}` or `{ok: false, said, refused}`. Each of events, pageviews and people
 * reads from two days before its newest kept day (the last 90 days for a new sheet) through today; the insights the
 * about.md names are read last, and one that can't be read never holds back the rest.
 */
export async function readPosthog({ kept, sheets = {}, about = {}, now, fetcher }) {
  const bound = boundOf(kept);
  if (bound === null || typeof kept?.key !== "string") return { ok: false, refused: true, said: "PostHog's project can't be read any more" };
  const today = dayOf(now);
  const tomorrow = dayOf(now + DAY_MS);
  const floor = dayOf(now - POSTHOG_FIRST_DAYS * DAY_MS);
  const sets = {};
  const full = [];
  for (const set of ["events", "pageviews", "people"]) {
    const newest = newestDay(sheets[set]);
    const from = newest === null ? floor : [dayOf(dayMs(newest) - OVERLAP_DAYS * DAY_MS), floor].sort().at(-1);
    const got = await fetchPosthogSet({ set, bound, key: kept.key, from, to: tomorrow, fetcher });
    if (!got.ok) return got;
    sets[set] = { rows: got.rows, more: false };
    if (got.full.length > 0) full.push(`${set}.csv`);
  }
  const ids = insightsOf(about);
  const insights = ids.length ? await fetchInsights({ bound, key: kept.key, ids, today, fetcher }) : { rows: [] };
  sets.insights = { rows: insights.rows, more: false };
  const said = [
    ...(full.length ? [`${full.join(" and ")} reached PostHog's ${POSTHOG_ROWS.toLocaleString("en-US")} rows in one day; those days are short`] : []),
    ...(insights.said ? [insights.said] : []),
  ];
  return { ok: true, sets, ...(said.length ? { said: said.join("; ") } : {}) };
}
