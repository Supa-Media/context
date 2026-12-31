/**
 * What an area shows of its one headline metric (the owner, 2026-11-24: one
 * metric per area; a second becomes a sub-area): its label, its latest
 * reading, how that stands against the target, the target written short, and
 * the trend's geometry. The list, the chart and the panel all draw from this.
 *
 * The reading is a workspace metric's, worked out as it is read, or the
 * area's own `metrics.csv`'s (`areaMetric.ts`).
 */

import type { Headline } from "../../data/headline";
import type { AreaReading } from "./areaMetric";
import { shortTarget } from "./shortTarget";
import { targetNumber, targetState, type TargetState } from "../../data/targets";
import type { Reading } from "./readings";
import { trendGeometry } from "../../data/Trend";
import type { TrendPoint } from "../../data/trendPoints";
import type { Seat } from "../areaSeat";
import { goalWords, verdictOf, type Verdict } from "../../data/verdict";

/** The verdict as the two-state colour the trend and value are drawn in. */
function stateFrom(verdict: Verdict | null, fallback: TargetState): TargetState {
  if (verdict === null) return fallback;
  return verdict.good ? "met" : "missed";
}

function fromArea(reading: Reading | AreaReading | undefined): reading is AreaReading {
  return reading !== undefined && "from" in reading;
}

/** The hover words, only when there is one for every number the trend draws. */
function pointsFor(reading: Reading): readonly TrendPoint[] {
  return reading.points !== undefined && reading.points.length === reading.series.length ? reading.points : [];
}

/** Null when the area names no metric. */
export function headlineOf(seat: Seat, reading: Reading | AreaReading | undefined, now: number = Date.now()): Headline | null {
  const metric = seat.metrics[0];
  if (metric === undefined) return null;
  const target = metric.target === null ? "" : shortTarget(metric.target);
  const goal = metric.target === null ? "" : goalWords(metric.target);
  const proposed = metric.proposed === true && metric.target !== null;
  // A proposed target is judged against nothing: no verdict, no colour.
  const judged = proposed ? null : metric.target;
  if (fromArea(reading)) {
    const verdict = reading.status === "ok" ? verdictOf(reading.value, judged, reading.start ?? null, now) : null;
    return {
      label: metric.name,
      target,
      value: reading.status === "none" ? (reading.value === "" ? null : reading.value) : reading.value.replace(/ days?$/, " d"),
      date: reading.date,
      state: judged === null ? "unknown" : stateFrom(verdict, reading.state),
      trend: reading.status === "ok" ? trendGeometry(reading.series, reading.limit) : null,
      points: reading.status === "ok" ? pointsFor(reading) : [],
      source: [reading.inputs, reading.when].filter((part) => part !== "").join(" · "),
      period: reading.period,
      status: reading.status,
      goal,
      verdict,
      proposed,
    };
  }
  const verdict = reading === undefined ? null : verdictOf(reading.value, judged, reading.start ?? null, now);
  return {
    label: metric.name,
    target,
    value: reading === undefined ? null : reading.value.replace(/ days?$/, " d"),
    date: reading?.date ?? "",
    state: judged === null ? "unknown" : stateFrom(verdict, targetState(reading, judged)),
    trend: reading === undefined ? null : trendGeometry(reading.series, targetNumber(reading, metric.target)),
    points: reading === undefined ? [] : pointsFor(reading),
    source: "",
    period: "",
    status: reading === undefined ? "none" : "ok",
    goal,
    verdict,
    proposed,
  };
}

/**
 * The time range written after a metric's name on a card, "" where there is
 * none or the name already says it, so "Weekly deploys" never reads
 * "Weekly deploys · this week" (the owner, 2026-11-26: "metric names need time?").
 */
export function periodBeside(headline: Pick<Headline, "label" | "period">): string {
  if (headline.period === "") return "";
  const named = /\b(hourly|daily|weekly|monthly|yearly|annual|today|this (hour|week|month|year)|per (hour|day|week|month))\b/i;
  return named.test(headline.label) ? "" : headline.period;
}
