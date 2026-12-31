/**
 * How a note's `metrics:` lines name a metric and its target. The data pages, the areas and the org chart all read and
 * write a metric through this. Pure.
 */

import type { PropertyValue } from "../listBlock/model";
import { list, text } from "../folderPage/noteLines";

export interface Metric {
  readonly name: string;
  /** What good looks like, as written: `2 days`, `under $600`. Null when none is set. */
  readonly target: string | null;
  /**
   * The target is proposed, not agreed yet: `Name · proposed target 200`. It is
   * drawn grey with no verdict (Dev2, 2026-11-29, the objective-led chart).
   */
  readonly proposed?: boolean;
}

/**
 * `Name · target 2 days` → name and target; a line with no target is all name.
 * Also reads `Name, target 2 days`, the form written by hand in a block list.
 */
export function parseMetric(line: string): Metric {
  const at = line.search(/\s*[,·]\s*(proposed\s+)?target\s+/i);
  if (at === -1) return { name: line.trim(), target: null };
  const rest = line.slice(at);
  const proposed = /^\s*[,·]\s*proposed\s/i.test(rest);
  const target = rest.replace(/^\s*[,·]\s*(proposed\s+)?target\s+/i, "").trim();
  const metric = { name: line.slice(0, at).trim(), target: target === "" ? null : target };
  return proposed && metric.target !== null ? { ...metric, proposed: true } : metric;
}

/**
 * The line a metric is written as, in the seat's `metrics: [...]`. An inline
 * list item cannot hold a comma (`setProperty.js` refuses it, and the save
 * failed with "cannot hold a comma"), so the target follows a middle dot and
 * a thousands comma is dropped: `under $1,000` is written `under $1000`.
 */
export function metricLine(metric: Metric): string {
  const name = metric.name.trim().replace(/,/g, "");
  const target = (metric.target?.trim() ?? "").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/,/g, "");
  return target === "" ? name : `${name} · ${metric.proposed === true ? "proposed " : ""}target ${target}`;
}

/**
 * An area's metrics as its `about.md` says them. The seat's own line is
 * `metrics: [Name · target over $5]`, its first item the area's one metric.
 * A `metric:` line (and a `target:` beside it) is read too, as the data
 * sources design review sketches it, and wins over `metrics:`: it is the
 * area's one metric, and any `metrics:` item of another name follows it.
 * Saving the seat writes the `metrics:` line and removes those two
 * (`seatChanges`), so the area says its metric once.
 */
export function metricsOf(props: Readonly<Record<string, PropertyValue>>): Metric[] {
  const listed = list(props.metrics).map(parseMetric);
  const single = text(props.metric);
  if (single === "") return listed;
  const said = parseMetric(single);
  const target = text(props.target);
  const first: Metric = target === "" ? said : { name: said.name, target };
  const key = first.name.toLowerCase();
  return [first, ...listed.filter((metric) => metric.name.trim().toLowerCase() !== key)];
}

/**
 * A metric's name as it is matched, between an area's line and a metric
 * note's `metric:`: any case, runs of spaces as one, and without commas,
 * which a seat line cannot hold (`metricLine` drops them), so "Revenue, net"
 * picked is still found as "Revenue net".
 */
export function metricKey(name: string): string {
  return name.replace(/,/g, "").trim().replace(/\s+/g, " ").toLowerCase();
}
