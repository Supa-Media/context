/** What the position chart and seat editor ask of Areas. */
import type { ComponentType } from "react";
import type { ListNote } from "@context/sdk/folder";
import type { Headline, Metric, MetricNote } from "./data";
import type { FolderPageHost, Listings } from "./folder";

export const AREA_KEY: "area";
export type Mode = "Visionary" | "Manager" | "Doer";
export const MODES: readonly Mode[];
export const MODE_TIPS: Readonly<Record<Mode, string>>;

/** The lines the editor can change. A null owner clears the area's own choice. */
export interface SeatEdit {
  readonly owner: string | null;
  readonly delegate: string | null;
  readonly modes: readonly Mode[];
  readonly metrics: readonly Metric[];
  readonly approvals: readonly string[];
}

/** On a read, owner includes inheritance. The dialog edits ownOwner instead. */
export interface Seat extends SeatEdit {
  readonly folder: string;
  readonly name: string;
  readonly about: { readonly target: string; readonly creates: boolean };
  readonly ownOwner: string | null;
  readonly ownerFrom: string | null;
}

export interface AreaReader {
  isArea(folder: string, root: string, notes: readonly ListNote[]): boolean;
  seatOf(folder: string, root: string, notes: readonly ListNote[]): Seat;
}

export interface AreaHeadlines {
  headline(seat: Seat, metric: Metric): Headline | null;
  readonly metrics: readonly MetricNote[];
}

export interface AreaChart extends AreaReader {
  useHeadlines(
    root: string,
    areas: readonly Seat[],
    notes: readonly ListNote[],
    host: FolderPageHost | undefined,
    listings: Listings | undefined,
  ): AreaHeadlines;
  readonly Metric: ComponentType<{ headline: Headline; wholeName?: boolean; small?: boolean }>;
  metricWords(headline: Headline): string;
  readonly Bar: ComponentType<{ headline: Headline; target: string | null }>;
}

/** Without Areas the chart still shows positions. */
export const AREAS: AreaReader | null;
export const AREA_CHART: AreaChart | null;
