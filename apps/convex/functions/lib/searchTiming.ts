/**
 * Recording a search's time from an action (`functions/searchTimings.ts`).
 *
 * A timing must never be how a search fails: the row is written after the
 * answer exists, and any failure to write it is swallowed here, once, rather
 * than at each call site.
 */


/** Longer than any search is allowed to run; anything past it is a broken clock. */
export const MAX_SEARCH_MS = 120_000;

export type SearchAnsweredBy = "fast" | "index" | "scan" | "none" | "failed";

export function clampSearchMs(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.min(MAX_SEARCH_MS, Math.max(0, Math.round(ms)));
}

export type SearchRefresh = "none" | "listed" | "rechecked" | "found" | "failed";

/** A refresh listing's counts. See `searchRefreshWorkValidator`. */
export type SearchRefreshWork = {
  touched: number;
  removed: number;
  pending: number;
  truncated: boolean;
  pages?: number;
  objects?: number;
};

