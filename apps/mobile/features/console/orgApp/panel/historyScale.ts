/**
 * The history chart's arithmetic: the points a reading's trend holds as numbers, round steps up the side, and where the
 * target's line goes. Pure.
 */
import { leadingNumber } from "../../files/folderPage/areas/readings";
import type { OrgMetric } from "../model";
import { barOf, type Reading } from "../readingWords";

export interface History {
  readonly points: readonly { readonly value: number; readonly said: string; readonly date: string }[];
  readonly target: number | null;
  readonly ticks: readonly { readonly at: number; readonly said: string }[];
  readonly low: number;
  readonly high: number;
}

/** The round number at or above `n`: 1, 2, 2.5 or 5 of its size. */
function roundUp(n: number): number {
  const size = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 2.5, 5, 10].find((k) => k * size >= n * (1 - 1e-9)) ?? 10) * size;
}

const short = (n: number): string => {
  const [scaled, unit] = Math.abs(n) >= 1e6 ? [n / 1e6, "M"] : Math.abs(n) >= 1e4 ? [n / 1e3, "k"] : [n, ""];
  return `${scaled.toLocaleString("en-US", { maximumFractionDigits: 2 })}${unit}`;
};

const lastWord = (said: string): string => /[a-z%]+$/i.exec(said.trim())?.[0].toLowerCase() ?? "";

/** The target on the points' own scale. The trend has it already placed among them, which holds even where the two are written in different units. */
function targetAt(reading: NonNullable<Reading>, bar: string, points: History["points"]): number | null {
  const written = leadingNumber(bar);
  if (written === null) return null;
  if (["", "%"].includes(lastWord(bar)) || lastWord(bar) === lastWord(points[0]!.said)) return written;
  if (reading.trend?.targetY == null) return null;
  const drawn = reading.trend.points.split(" ").map((pair) => Number(pair.split(",")[1]));
  const other = points.findIndex((point) => point.value !== points[0]!.value);
  if (other === -1 || drawn[other] === undefined || drawn[other] === drawn[0]) return null;
  return points[0]!.value + ((reading.trend.targetY - drawn[0]!) * (points[other]!.value - points[0]!.value)) / (drawn[other]! - drawn[0]!);
}

/** Null when there are fewer than two readings to draw a line between. */
export function historyOf(metric: OrgMetric, reading: Reading): History | null {
  if (reading === null || reading.points.length < 2) return null;
  const read = reading.points.map((point) => ({ value: leadingNumber(point.value), said: point.value, date: point.date }));
  if (read.some((point) => point.value === null)) return null;
  const points = read as History["points"];
  const target = metric.target === null ? null : targetAt(reading, barOf(metric.target), points);
  const all = [0, ...points.map((point) => point.value), ...(target === null ? [] : [target])];
  const [least, most] = [Math.min(...all), Math.max(...all)];
  const step = roundUp((most - least || 1) / 4);
  const low = Math.floor(least / step) * step;
  const high = Math.ceil(most / step) * step || step;
  const sign = /^[^\d.-]*/.exec(points[0]!.said)![0].trim();
  const unit = lastWord(points[0]!.said) === "%" ? "%" : "";
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step).map((at) => ({ at, said: `${at < 0 ? "-" : ""}${sign}${short(Math.abs(at))}${unit}` }));
  return { points, target, ticks, low, high };
}

/** Which points' dates have room under the line: the last always, and evenly back from it. */
export function datesShown(count: number, room: number, each = 56): number[] {
  const every = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(room / each))));
  return Array.from({ length: count }, (_, i) => i).filter((i) => (count - 1 - i) % every === 0);
}
/** A period's first day: "Nov 18" of "Nov 18 – Nov 24". */
export const shortDate = (date: string): string => date.split(" – ")[0]!.split(",")[0]!;
