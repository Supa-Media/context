/**
 * The Usage page's three sections on visits, as data: when people visit, where they come from and who they are, from
 * `audience` in `usageAnalytics.report`. Pure functions; the HTML is `visits.ts`. Times are Eastern Time.
 */
import { VISIT_SOURCES, type VisitSource } from "@context/shared";
import type { UsageAudience, UsageAudienceSite } from "@context/convex/functions/lib/adminFns/usageAnalyticsShape";
import type { GraphPoint } from "../graph";

const HOUR_MS = 3_600_000;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
/** A peak is named only with at least this many visits behind it. */
const PEAK_VISITS = 5;

/** The switch's options: its value in the address, what it says, and the site it reads. */
export const VISIT_SITES = [
  ["both", "Both sites", "both"],
  ["ctx", "context.lc", "context.lc"],
  ["tex", "tex.lc", "tex.lc"],
] as const;

export function audienceSite(audience: UsageAudience, picked: string): UsageAudienceSite | undefined {
  const site = VISIT_SITES.find(([value]) => value === picked)?.[2] ?? "both";
  return audience.sites.find((s) => s.site === site);
}

const EASTERN = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", hour: "numeric", hourCycle: "h23", day: "numeric" });
const EASTERN_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

function eastern(ms: number): { weekday: number; hour: number; date: string } {
  const parts = Object.fromEntries(EASTERN.formatToParts(ms).map((p) => [p.type, p.value]));
  return { weekday: DAYS.indexOf(parts.weekday as (typeof DAYS)[number]), hour: Number(parts.hour), date: parts.day };
}

const clock = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
const visits = (n: number) => (n === 0 ? "No visits" : n === 1 ? "1 visit" : `${n} visits`);
const sum = (values: readonly number[]) => values.reduce((total, v) => total + v, 0);

/** The one highest point, when it stands alone and has enough behind it; -1 otherwise. */
function peakOf(values: readonly number[], behind: readonly number[] = values): number {
  const top = Math.max(...values);
  const at = values.indexOf(top);
  return values.lastIndexOf(top) === at && behind[at] >= PEAK_VISITS ? at : -1;
}

type Drawn = { points: GraphPoint[]; peak: number };
export type VisitTimes = {
  hours: Drawn & { start: string };
  /** Null over 24 hours, which has no week in it. */
  days: (Drawn & { average: boolean }) | null;
  /** "around <hour>" and "on <weekday>", whichever stand out. */
  busiest: { hour: string | null; day: string | null };
};

/** Null when no likely person visited. */
export function visitTimes(audience: UsageAudience, site: UsageAudienceSite, window: string): VisitTimes | null {
  if (sum(site.hours) === 0) return null;
  if (window === "1") {
    const today = eastern(audience.until).date;
    const cells = Array.from({ length: 24 }, (_, i) => {
      const { weekday, hour, date } = eastern(audience.from + i * HOUR_MS);
      return { hour, day: date === today ? "Today" : "Yesterday", value: site.hours[weekday * 24 + hour] ?? 0 };
    });
    const peak = peakOf(cells.map((c) => c.value));
    return {
      hours: {
        points: cells.map((c) => ({ label: clock(c.hour), value: c.value, tip: `${c.day} ${clock(c.hour)} · ${visits(c.value)}` })),
        peak,
        start: `${cells[0].day} ${clock(cells[0].hour)}`,
      },
      days: null,
      busiest: { hour: peak < 0 ? null : clock(cells[peak].hour), day: null },
    };
  }
  const byHour = Array.from({ length: 24 }, (_, hour) => sum(DAYS.map((_day, d) => site.hours[d * 24 + hour] ?? 0)));
  const totals = DAYS.map((_day, d) => sum(site.hours.slice(d * 24, d * 24 + 24)));
  // Seven days hold each weekday about once; longer windows hold some weekdays more often than others.
  const average = window !== "7";
  const elapsed = average ? weekdaysIn(audience.from, audience.until) : [];
  const values = average ? totals.map((t, d) => (elapsed[d] > 0 ? t / elapsed[d] : 0)) : totals;
  const hourPeak = peakOf(byHour);
  const dayPeak = peakOf(values, totals);
  return {
    hours: { points: byHour.map((value, hour) => ({ label: clock(hour), value, tip: `${clock(hour)} · ${visits(value)}` })), peak: hourPeak, start: "" },
    days: {
      points: DAYS.map((day, d) => ({
        label: day.slice(0, 3),
        value: values[d],
        tip: average ? `${day} · ${values[d].toFixed(1)} visits on average` : `${day} · ${visits(values[d])}`,
      })),
      peak: dayPeak,
      average,
    },
    busiest: { hour: hourPeak < 0 ? null : clock(hourPeak), day: dayPeak < 0 ? null : average ? `${DAYS[dayPeak]}s` : DAYS[dayPeak] },
  };
}

/** How many of each weekday the window held, Monday first; the first and last are parts of a day. */
function weekdaysIn(from: number, until: number): number[] {
  const hours = DAYS.map(() => 0);
  for (let t = from; t < until; t += HOUR_MS) hours[eastern(t).weekday] += Math.min(HOUR_MS, until - t) / HOUR_MS;
  return hours.map((h) => h / 24);
}

export type SourceRow = { label: string; visits: number; pct: number; width: number };

/** Most first, with what we could not name last. */
export function sourceRows(site: UsageAudienceSite): SourceRow[] {
  const known = site.sources.filter((s) => s.visits > 0 && s.source in VISIT_SOURCES);
  const total = sum(known.map((s) => s.visits));
  const most = Math.max(...known.map((s) => s.visits));
  return known
    .sort((a, b) => Number(a.source === "other") - Number(b.source === "other") || b.visits - a.visits)
    .map((s) => ({
      label: VISIT_SOURCES[s.source as VisitSource],
      visits: s.visits,
      pct: Math.round((s.visits / total) * 100),
      width: (s.visits / most) * 100,
    }));
}

/** The day recording began, "Dec 22", when part of the window is before it; null once the whole window is after. */
export function recordedSince(audience: UsageAudience): string | null {
  return audience.since !== null && audience.since > audience.from ? EASTERN_DAY.format(audience.since) : null;
}
