/**
 * WHO IS VISITING, WHEN, AND FROM WHERE (Dev, 2026-12-22): the Usage page's three sections on visits, read from
 * PostHog in one question.
 *
 * A visit is one session on context.lc or tex.lc, the same visits the tiles count, and each is exactly one of:
 *
 *  - **signed in**: it was already signed in when it came, or opened the staff pages. Somebody who signs in during the visit arrived as a
 *    stranger, so they stay a visitor and their source is not lost with them.
 *  - **people**: not signed in, and somebody scrolled, tapped or typed (`TOUCH_EVENT`). Visits from before that event
 *    shipped count when they pressed something, or were in use longer than an untouched page can be.
 *  - **unclear**: neither. A bot posing as a browser lands here, and so does a person who left at once.
 *
 * Known bots are apart from all three: the SDK sends them as their own event and nothing else.
 *
 * Hours and sources count `people` only. Answers are fixed words and numbers, never a person or an address.
 */

import { ACTIVE_EVENT, BOT_EVENT, BUTTON_EVENT, isVisitSource, TOUCH_EVENT, VISIT_EVENT } from "@context/shared";
import { ACTION_LIST, at, count, COUNTED, SESSION, SITE_LIST, USAGE_SITES, windowDays, DAY_MS, type Row } from "./usageQueryParts";
import type { UsageAudience, UsageAudienceSite } from "./usageAnalyticsShape";

const HOUR_MS = 3_600_000;
/** Both sites together; a site of its own because people cannot be added up. */
export const BOTH_SITES = "both";
/**
 * An untouched page in front ticks at most four times before `activeTime` calls it idle, so a fifth means a person.
 * Read only for visits from before `TOUCH_EVENT`.
 */
const TICKS_OF_A_PERSON = 5;
/** Before this nothing sent `VISIT_EVENT`, so the search for the first one starts here. */
const SHIPPED_AFTER = Date.UTC(2026, 11, 1);

export type AudienceWindow = { from: number; until: number };

/** The tiles' days, except that one day is the last 24 clock hours: today alone has no evening until the evening. */
export function audienceWindow(days: number, now: number): AudienceWindow {
  if (days <= 1) return { from: Math.floor(now / HOUR_MS) * HOUR_MS - 23 * HOUR_MS, until: now };
  const from = Date.parse(`${windowDays(days, now)[0]}T00:00:00Z`);
  return { from, until: Math.min(now, from + days * DAY_MS) };
}

const PRESSED = `'${TOUCH_EVENT}', '${BUTTON_EVENT}', '$autocapture', 'signup_started', 'signup_submitted', ${ACTION_LIST}`;
/** tex.lc never tells PostHog who signed in, so its staff dashboard, which only our team opens, says it instead. */
const STAFF_PAGE = "event = '$screen' AND properties.$screen_name = '/admin'";
const HOST = "toString(properties.$host)";

/** One question with five parts, each row `[part, site, key, visits, people]`. */
export function audienceQuery({ from, until }: AudienceWindow): string {
  const inWindow = `properties.$host IN (${SITE_LIST}) AND timestamp >= ${at(from)} AND timestamp <= ${at(until)}`;
  const visits =
    `SELECT arrayJoin([host, '${BOTH_SITES}']) AS site, kind, source, person, started FROM (` +
    `SELECT ${HOST} AS host, ${SESSION} AS session, any(person_id) AS person, ` +
    `toTimeZone(min(timestamp), 'America/New_York') AS started, ` +
    `argMinIf(coalesce(toString(properties.source), ''), timestamp, event = '${VISIT_EVENT}') AS source, ` +
    `multiIf(countIf(${STAFF_PAGE}) > 0 OR (countIf(coalesce(toString(properties.$user_id), '') != '') > 0 AND countIf(event = 'signin_code_submitted') = 0), 'signed_in', ` +
    `countIf(event IN (${PRESSED}, 'signin_code_submitted')) > 0 OR countIf(event = '${ACTIVE_EVENT}') >= ${TICKS_OF_A_PERSON}, 'people', 'unclear') AS kind ` +
    `FROM events WHERE ${inWindow} AND event IN ('$screen', '${ACTIVE_EVENT}', '${VISIT_EVENT}', ${PRESSED}, 'signin_code_submitted', '${BOT_EVENT}') ` +
    // For an hour on 2026-12-22 bots sent their other events too; their sessions are still not visits.
    `GROUP BY host, session HAVING countIf(${COUNTED}) > 0 AND countIf(event = '${BOT_EVENT}') = 0)`;
  return [
    `SELECT 'who' AS part, site, kind AS key, count() AS visits, count(DISTINCT person) AS people FROM (${visits}) GROUP BY site, kind LIMIT 50`,
    `SELECT 'hour' AS part, site, concat(toString(toDayOfWeek(started)), ' ', toString(toHour(started))) AS key, count() AS visits, count(DISTINCT person) AS people ` +
      `FROM (${visits}) WHERE kind = 'people' GROUP BY site, key LIMIT 1000`,
    `SELECT 'source' AS part, site, source AS key, count() AS visits, count(DISTINCT person) AS people ` +
      `FROM (${visits}) WHERE kind = 'people' AND source != '' GROUP BY site, source LIMIT 200`,
    `SELECT 'bots' AS part, ${HOST} AS site, '' AS key, count(DISTINCT ${SESSION}) AS visits, count(DISTINCT person_id) AS people ` +
      `FROM events WHERE ${inWindow} AND event = '${BOT_EVENT}' GROUP BY site LIMIT 10`,
    `SELECT 'since' AS part, '' AS site, toString(toUnixTimestamp(min(timestamp))) AS key, count() AS visits, count(DISTINCT person_id) AS people ` +
      `FROM events WHERE event = '${VISIT_EVENT}' AND properties.$host IN (${SITE_LIST}) AND timestamp >= ${at(SHIPPED_AFTER)} LIMIT 1`,
  ].join(" UNION ALL ");
}

const whole = (value: unknown) => Math.round(count(value));

/** PostHog's rows as the page's figures. A site, kind, hour or source we did not name is dropped. */
export function shapeAudience(rows: readonly Row[], { from, until }: AudienceWindow): UsageAudience {
  const part = (name: string, site: string) => rows.filter((row) => row[0] === name && row[1] === site);
  const siteOf = (site: string): UsageAudienceSite => {
    const reach = (kind: string) => {
      const row = part("who", site).find((candidate) => candidate[2] === kind);
      return { visits: whole(row?.[3]), unique: whole(row?.[4]) };
    };
    const hours = Array.from({ length: 168 }, () => 0);
    for (const row of part("hour", site)) {
      const named = /^([1-7]) (\d|1\d|2[0-3])$/.exec(String(row[2]));
      if (named) hours[(Number(named[1]) - 1) * 24 + Number(named[2])] = whole(row[3]);
    }
    const hosts: readonly string[] = site === BOTH_SITES ? USAGE_SITES : [site];
    return {
      site,
      people: reach("people"),
      signedIn: reach("signed_in"),
      unclear: reach("unclear"),
      bots: hosts.reduce((total, host) => total + whole(part("bots", host)[0]?.[3]), 0),
      hours,
      sources: part("source", site)
        .filter((row) => isVisitSource(row[2]) && whole(row[3]) > 0)
        .map((row) => ({ source: row[2] as string, visits: whole(row[3]) }))
        .sort((a, b) => b.visits - a.visits),
    };
  };
  const first = part("since", "")[0];
  return {
    from,
    until,
    since: first !== undefined && whole(first[3]) > 0 && whole(first[2]) > 0 ? whole(first[2]) * 1000 : null,
    sites: [BOTH_SITES, ...USAGE_SITES].map(siteOf),
  };
}
