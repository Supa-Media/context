/**
 * The org chart behind the Projects page's Leads and Areas (`projectFocus.ts`): the read the Org page makes. The
 * chart last read is kept, so coming back draws them at once, and is asked for again when it is over five minutes
 * old. It is forgotten with the page cache, so signing out leaves nothing for the next account. A
 * workspace with no chart, or a reader it is not shown to, has the ranked List instead.
 */

import { useEffect, useReducer, useState } from "react";
import { pageCacheGeneration, type LeadChart } from "@context/sdk/folder";

export type LeadChartRead = () => Promise<LeadChart>;

/** How long a kept chart is used before it is asked for again: the read is a heavy one, and a chart rarely changes. */
export const CHART_FRESH_MS = 5 * 60_000;
/** The longest the list waits for the chart before it is drawn whole; the read itself may take over a minute. */
export const CHART_WAIT_MS = 2_500;

/** A chart, and the page cache it was read beside (`pageCacheGeneration`): signing out ends that one. */
type Kept = { readonly chart: LeadChart; readonly at: number; readonly generation: number };
const kept = new Map<string, Kept>();

function keptFor(workspaceId: string, generation: number): Kept | undefined {
  const last = kept.get(workspaceId);
  return last?.generation === generation ? last : undefined;
}

/** `known`: the list can be drawn. The chart is here, there is none to have, or it has been waited for long enough. */
export function useLeadChart(read: LeadChartRead | undefined, workspaceId: string | null, enabled: boolean): { chart: LeadChart | null; known: boolean } {
  const asking = enabled && read !== undefined && workspaceId !== null;
  const generation = pageCacheGeneration();
  // Set when a read ends or has been waited for: whose it was. The chart itself is always the kept one.
  const [settled, setSettled] = useState<{ workspaceId: string; generation: number } | null>(null);
  const [, landed] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!asking) return;
    const last = keptFor(workspaceId, generation);
    if (last !== undefined && Date.now() - last.at < CHART_FRESH_MS) return;
    let current = true;
    const settle = () => current && setSettled({ workspaceId, generation });
    const waited = setTimeout(settle, CHART_WAIT_MS);
    read()
      .then(
        (chart) => {
          // An answer to somebody who has since signed out is nobody's.
          if (pageCacheGeneration() !== generation) return;
          kept.set(workspaceId, { chart, at: Date.now(), generation });
          if (current) landed();
        },
        // The last chart read stands; with none, the page is the ranked List.
        () => undefined,
      )
      .finally(settle);
    return () => {
      current = false;
      clearTimeout(waited);
    };
  }, [asking, read, workspaceId, generation]);
  if (!asking) return { chart: null, known: true };
  const chart = keptFor(workspaceId, generation)?.chart ?? null;
  return { chart, known: chart !== null || (settled?.workspaceId === workspaceId && settled.generation === generation) };
}

/** For tests: forget the charts read. */
export function forgetLeadCharts(): void {
  kept.clear();
}
