/**
 * How many errors a month do we have, and do the web app's reach PostHog with readable stacks? (SUPA-256)
 *
 * Moving errors from Sentry to PostHog is free only under PostHog's 100,000 exceptions a month, so this reads the
 * last 30 days from both before the move, and what arrived after it. Run by `.github/workflows/error-volume-check.yml`.
 *
 * THE LOG IS PUBLIC. It prints bands and yes or no, never a count, an error, an answer's body, a project or a key.
 */
import { pathToFileURL } from "node:url";

export const FREE_A_MONTH = 100_000;
const BANDS = [0, 100, 1_000, 5_000, 10_000, 25_000, 50_000, 75_000, FREE_A_MONTH];

/** `under 5,000`: the smallest band that holds `count`. */
export function band(count) {
  if (!Number.isFinite(count) || count < 0) return "unknown";
  if (count === 0) return "none";
  const top = BANDS.find((edge) => count < edge);
  return top === undefined ? `${FREE_A_MONTH.toLocaleString("en-US")} or more` : `under ${top.toLocaleString("en-US")}`;
}

/** Every error Sentry was sent, dropped and over-quota ones included: PostHog would be sent them all. */
export function sentryTotal(body) {
  if (!Array.isArray(body?.groups)) return null;
  const totals = body.groups.map((group) => group?.totals?.["sum(quantity)"]);
  return totals.every((total) => Number.isFinite(total)) ? totals.reduce((sum, total) => sum + total, 0) : null;
}

/**
 * One row: all exceptions, then production web ones in the last day, how many of those resolved to our source, and the
 * gateway's and incident inbox's own in the last day (they carry `$exception_source` and no environment), and how many
 * of those resolved.
 */
export const POSTHOG_QUERY = `select count(),
  countIf(properties.app_env = 'production' and timestamp > now() - interval 1 day),
  countIf(properties.app_env = 'production' and timestamp > now() - interval 1 day
    and replaceAll(toString(properties.$exception_list), ' ', '') like '%"resolved":true%'),
  countIf(notEmpty(toString(properties.$exception_source)) and timestamp > now() - interval 1 day),
  countIf(notEmpty(toString(properties.$exception_source)) and timestamp > now() - interval 1 day
    and replaceAll(toString(properties.$exception_list), ' ', '') like '%"resolved":true%')
  from events where event = '$exception' and timestamp > now() - interval 30 day`;

export function posthogRow(body) {
  const row = body?.results?.[0];
  return Array.isArray(row) && row.length === 5 && row.every((value) => Number.isFinite(value)) ? row : null;
}

async function ask(url, init, fetchImpl) {
  try {
    const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(30_000) });
    return { status: response.status, body: response.ok ? await response.json() : null };
  } catch {
    return { status: 0, body: null };
  }
}

export async function check(env, { fetchImpl = fetch, log = console.log } = {}) {
  const ingest = env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com";
  const host = ingest.replace(".i.posthog.com", ".posthog.com").replace(/\/$/, "");
  const [sentry, posthog] = await Promise.all([
    ask(`https://sentry.io/api/0/organizations/${encodeURIComponent(env.SENTRY_ORG ?? "")}/stats_v2/?field=sum(quantity)&category=error&statsPeriod=30d&interval=1d&groupBy=outcome`,
      { headers: { Authorization: `Bearer ${env.SENTRY_AUTH_TOKEN ?? ""}` } }, fetchImpl),
    ask(`${host}/api/projects/${encodeURIComponent(env.POSTHOG_PROJECT_ID ?? "")}/query/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.POSTHOG_PERSONAL_API_KEY ?? ""}`, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh: "force_blocking", query: { kind: "HogQLQuery", query: POSTHOG_QUERY } }),
    }, fetchImpl),
  ]);
  const before = sentryTotal(sentry.body);
  const row = posthogRow(posthog.body);
  log(`Sentry errors, 30 days, every outcome: ${before === null ? `not read (HTTP ${sentry.status})` : band(before)}`);
  log(`PostHog exceptions, 30 days: ${row === null ? `not read (HTTP ${posthog.status})` : band(row[0])}`);
  if (row !== null) {
    log(`Production web errors in PostHog, last day: ${band(row[1])}`);
    log(`Any of those read back as our source: ${row[2] > 0 ? "yes" : "no"}`);
    log(`Server errors in PostHog, last day: ${band(row[3])}`);
    log(`Any server error read back as our source: ${row[4] > 0 ? "yes" : "no"}`);
  }
  if (before === null || row === null) {
    log("RESULT: NOT KNOWN. One of the two could not be read.");
    return 2;
  }
  const fits = before + row[0] < FREE_A_MONTH;
  log(fits ? "RESULT: FITS the free 100,000 a month." : "RESULT: DOES NOT FIT the free 100,000 a month.");
  return fits ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await check(process.env);
