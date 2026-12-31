/** Types for `areaLines.cjs`; see that file for the reasons. */

import type { ModeName } from "./areaBots.cjs";

/** What a front matter line holds. */
export type LineValue = string | readonly string[];
export type Lines = Readonly<Record<string, LineValue>>;

export declare const AREA_KEY: "area";
export type Mode = ModeName;
export declare const MODES: readonly Mode[];

export type Contribution = "adds up" | "converts" | "drives" | "protects" | "comes first";
export declare const CONTRIBUTIONS: readonly { readonly word: Contribution; readonly detail: string }[];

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

export declare function text(value: LineValue | undefined): string;
export declare function list(value: LineValue | undefined, commas?: boolean): string[];
export declare function parseMetric(line: string): Metric;
export declare function metricOfLine(line: LineValue | null | undefined): Metric | null;
export declare function metricLine(metric: Metric): string;
export declare function metricsOf(props: Lines): Metric[];
export declare function metricKey(name: string): string;

/** What an area's `about.md` says of who holds it and how it is doing. */
export interface Seat {
  /** The area's folder path. */
  readonly folder: string;
  /** The folder's name as drawn. */
  readonly name: string;
  /** The note the seat's lines are written to, and whether writing creates it. */
  readonly about: { readonly target: string; readonly creates: boolean };
  /** The owner this folder names itself; null when it names none. */
  readonly ownOwner: string | null;
  /** Who holds it: its own owner, else the nearest area above that names one. */
  readonly owner: string | null;
  /** The area the owner comes from when it is not this one; null when it is its own or nobody's. */
  readonly ownerFrom: string | null;
  /**
   * The one bot (or Tex) that acts for this area's person owner here, with the
   * area's modes and approval rules (the owner, 2026-11-25: "1 delegate per
   * area"). A person is never one, and an area a bot owns has none.
   */
  readonly delegate: string | null;
  readonly modes: readonly Mode[];
  readonly metrics: readonly Metric[];
  readonly approvals: readonly string[];
  /** How it helps the objective (`contributes:`); null or absent when it says none. */
  readonly contributes?: Contribution | null;
}

/** The edits a seat pop-up saves. */
export interface SeatEdit {
  readonly owner: string | null;
  readonly delegate: string | null;
  readonly modes: readonly Mode[];
  readonly metrics: readonly Metric[];
  readonly approvals: readonly string[];
  /** Absent leaves the `contributes:` line as it is; null removes it. */
  readonly contributes?: Contribution | null;
}
