/**
 * The last readings the gateway gave for each workspace, so a page opened again draws them at once and changes them when
 * new ones come (Seyi, 2026-12-25: "will the metrics load fast btw?"). In memory only: a reload starts with none, and
 * signing out, or leaving the workspace, forgets them.
 */
import type { MetricNote } from "../../data/metrics";
import type { GatewayReading } from "./gatewayReadings";

/** A metric and what it is worked out from: a note edited since has no kept reading. */
export const readingKey = (metric: Pick<MetricNote, "path" | "formula" | "every" | "on">): string => `${metric.path}|${metric.formula}|${metric.every}|${metric.on}`;

const kept = new Map<string, Map<string, GatewayReading | null>>();
/** Goes up when anything is forgotten, so an answer still on its way for the account that left is not kept. */
let era = 0;
export const readingsEra = (): number => era;

export function keepReadings(workspaceId: string, metrics: readonly MetricNote[], readings: ReadonlyMap<string, GatewayReading | null>, asked: number): void {
  if (asked !== era) return;
  const mine = kept.get(workspaceId) ?? new Map<string, GatewayReading | null>();
  for (const metric of metrics) if (readings.has(metric.path)) mine.set(readingKey(metric), readings.get(metric.path) ?? null);
  kept.set(workspaceId, mine);
}

/** What is kept for `metrics`, by path; null where none of them is. */
export function keptReadings(workspaceId: string | null, metrics: readonly MetricNote[]): Map<string, GatewayReading | null> | null {
  const mine = workspaceId === null ? undefined : kept.get(workspaceId);
  if (mine === undefined) return null;
  const out = new Map<string, GatewayReading | null>();
  for (const metric of metrics) if (mine.has(readingKey(metric))) out.set(metric.path, mine.get(readingKey(metric)) ?? null);
  return out.size === 0 ? null : out;
}

/** Another account in this tab must never see what this one read; `workspaceId` forgets one somebody has left. */
export function forgetReadings(workspaceId?: string): void {
  era += 1;
  if (workspaceId === undefined) kept.clear();
  else kept.delete(workspaceId);
}
