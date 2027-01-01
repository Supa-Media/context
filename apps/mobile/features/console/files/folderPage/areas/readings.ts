/**
 * A seat's metric readings, from the area's own `metrics.csv`: one row per
 * reading, `date, metric, value, source, by` (the owner, 2026-11-23: metric
 * readings are rows in the area's own `metrics.csv`; each source only says
 * who writes the rows).
 *
 * Read with the sheets module's own parser (`apps/mcp/src/sheets/csv.js`), so
 * the app and the agents that append rows agree on what a row is. A value is
 * kept as written ("$512", "2.4 days", "7/10"): the sheet, not this file,
 * decides how a number is shown. The series is the leading number of each
 * value, in date order, for the box's sparkline.
 */

import { dateMs, parseSheet } from "../../../../../../mcp/src/sheets/csv.js";
import { leadingNumber } from "../../data/targets";
import type { Metric } from "../../data/metricLines";
import { rowDateWords, type TrendPoint } from "../../data/trendPoints";

export const METRICS_SHEET = "metrics.csv";

export interface Reading {
  /** The latest value, as written. */
  readonly value: string;
  /** Its date, `YYYY-MM-DD`, or "" when the row named none. */
  readonly date: string;
  /** Every reading's leading number, oldest first; the ones with none are left out. */
  readonly series: readonly number[];
  /** The oldest dated reading with a number, where a goal's pace line starts; absent when none says when. */
  readonly start?: { readonly value: number; readonly at: number } | null;
  /** What hovering each number of `series` says, in the same order (`trendPoints.ts`); absent where none is known. */
  readonly points?: readonly TrendPoint[];
}

/** Readings by metric name, lower-cased. */
export type Readings = ReadonlyMap<string, Reading>;

type Row = Readonly<Record<string, string>>;

function column(columns: readonly { name: string }[], name: string): string | null {
  return columns.find((c) => c.name.trim().toLowerCase() === name)?.name ?? null;
}

export function readingsOf(text: string): Readings {
  const sheet = parseSheet(text) as unknown as { columns: { name: string }[]; rows: Row[] };
  const metric = column(sheet.columns, "metric");
  const value = column(sheet.columns, "value");
  const date = column(sheet.columns, "date");
  const out = new Map<string, Reading>();
  if (metric === null || value === null) return out;
  const byMetric = new Map<string, { date: string; value: string; at: number }[]>();
  sheet.rows.forEach((row, at) => {
    const name = (row[metric] ?? "").trim().toLowerCase();
    const written = (row[value] ?? "").trim();
    if (name === "" || written === "") return;
    const list = byMetric.get(name) ?? [];
    list.push({ date: date === null ? "" : (row[date] ?? "").trim(), value: written, at });
    byMetric.set(name, list);
  });
  for (const [name, list] of byMetric) {
    // Date order, and the sheet's own order among rows of one date: the later row is the newer reading.
    // By time, so `2026-11-24T09:00:30Z` sorts after `2026-11-24T09:00Z`; a date that does not read keeps text order.
    const when = (d: string) => {
      const ms = dateMs(d) as number;
      return Number.isNaN(ms) ? null : ms;
    };
    const ordered = [...list].sort((a, b) => {
      const ta = when(a.date);
      const tb = when(b.date);
      if (ta !== null && tb !== null && ta !== tb) return ta - tb;
      if (ta === null || tb === null) {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      }
      return a.at - b.at;
    });
    const last = ordered[ordered.length - 1]!;
    const numbered = ordered.filter((r) => leadingNumber(r.value) !== null);
    const series = numbered.map((r) => leadingNumber(r.value) as number);
    const points = numbered.map((r) => ({ value: r.value, date: rowDateWords(r.date) }));
    let start: { value: number; at: number } | null = null;
    for (const row of ordered) {
      const at = when(row.date);
      const n = leadingNumber(row.value);
      if (at !== null && n !== null) {
        start = { value: n, at };
        break;
      }
    }
    out.set(name, { value: last.value, date: last.date, series, start, points });
  }
  return out;
}

export function readingFor(readings: Readings | undefined, metric: Metric): Reading | undefined {
  return readings?.get(metric.name.trim().toLowerCase());
}

