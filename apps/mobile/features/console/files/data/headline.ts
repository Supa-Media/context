/**
 * A metric as it is drawn beside its target: the area list, the chart, the panel and the org chart all draw one of
 * these. Areas works it out (`folderPage/areas/headline.ts`).
 */

import type { TargetState } from "./targets";
import type { TrendGeometry } from "./Trend";
import type { TrendPoint } from "./trendPoints";
import type { Verdict } from "./verdict";

export type ReadingStatus = "ok" | "hidden" | "none" | "loading";

export interface Headline {
  readonly label: string;
  /** The target as the narrow column writes it, `< 800 ms`; "" when none is set. */
  readonly target: string;
  /** The latest reading as written, `d` for days; null before the first reading. */
  readonly value: string | null;
  readonly date: string;
  readonly state: TargetState;
  readonly trend: TrendGeometry | null;
  /** What hovering each point of the trend says, in its order; empty when nothing is known. */
  readonly points: readonly TrendPoint[];
  /** "Stripe + Cloudflare · last row 1h ago" for a workspace metric; "" for `metrics.csv`. */
  readonly source: string;
  /** "7d", "MTD": the time range the value covers, tagged beside the label; "" when nothing says. */
  readonly period: string;
  /** Hidden or still being worked out: drawn muted. */
  readonly status: ReadingStatus;
  /** The target in words, `aim 100+`, `under $500`, `of 15`; "" when none is set. */
  readonly goal: string;
  /** Exceeds target, On target, On pace, Under target or Needs a look; null when nothing can be said (`verdict.ts`). */
  readonly verdict: Verdict | null;
  /** The target is proposed, not agreed: drawn grey, with no verdict (`metricLines.ts`, `Metric.proposed`). */
  readonly proposed: boolean;
}
