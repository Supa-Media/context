/**
 * An area's numbers, as Organization reads and draws them. The console supplies these from Metrics
 * (`apps/mobile/features/console/appHosts/organization/data.ts`), which checks that what it gives fits.
 * Only what the chart uses is here: a name added is a promise Context then has to keep.
 */
import type { ReactNode } from "react";
import type { ListNote, Properties } from "@context/sdk/folder";

/** One line of an area's `metrics:`, as written there. */
export interface Metric {
  readonly name: string;
  readonly target: string | null;
  /** Proposed and not agreed yet: drawn grey, with no verdict. */
  readonly proposed?: boolean;
}
export function metricsOf(properties: Properties): Metric[];
export function metricLine(metric: Metric): string;
/** How a metric's name is compared with another. */
export function metricKey(name: string): string;

/** The workspace's note about a metric. */
export interface MetricNote {
  readonly path: string;
  readonly slug: string;
  readonly name: string;
  readonly formula: string;
  readonly every: string;
  readonly format: string;
  readonly on: string;
  readonly empty: string;
  readonly hold: boolean;
  readonly short?: string;
}
export function metricOf(note: ListNote): MetricNote;
export function workspaceMetricFor<Note extends Pick<MetricNote, "name">>(name: string, metrics: readonly Note[]): Note | null;
/** Whether a formula can be read, and what to say when it can't. */
export function parse(formula: string): { readonly ok: true } | { readonly ok: false; readonly message: string };

export interface TrendGeometry {
  readonly points: string;
  readonly targetY: number | null;
  readonly lastX: number;
  readonly lastY: number;
}
type TargetState = "met" | "missed" | "unknown";
export function Trend(props: { geometry: TrendGeometry; state: TargetState; width: number; height: number }): ReactNode;

/** An area's first number, ready to draw. */
export interface Headline {
  readonly label: string;
  readonly target: string;
  /** The latest reading as written; null before the first. */
  readonly value: string | null;
  readonly date: string;
  readonly state: TargetState;
  readonly trend: TrendGeometry | null;
  readonly points: readonly { readonly value: string; readonly date: string }[];
  readonly source: string;
  readonly period: string;
  readonly status: "ok" | "hidden" | "none" | "loading";
  readonly goal: string;
  readonly verdict: { readonly kind: "exceeds" | "on" | "pace" | "under" | "over"; readonly words: string; readonly good: boolean; readonly pace: string } | null;
  readonly proposed: boolean;
}

export function leadingNumber(value: string): number | null;
export function splitTarget(target: string | null): { mode: "over" | "under"; value: string };
/** How far along a reading is to its target, 0 to 1; null when that can't be said. */
export function progressOf(value: string | null, target: string | null, now: number): number | null;
export function alongOf(value: string | null, target: string | null, now: number): number | null;
/** Each point's share of a line's width, for hovering it. */
export function hitStrips(xs: readonly number[], width: number): { left: number; width: number }[];
