/**
 * The org chart behind the Projects List's Lead menu (`projectLeads.ts`): the read the Org page makes. The
 * chart last read is kept, so coming back draws the menu at once, and is asked for again when it is over five minutes
 * old. It is forgotten with the page cache, so signing out leaves nothing for the next account. A
 * workspace with no chart, or a reader it is not shown to, has no Lead menu.
 */

import type { Id } from "@context/convex/_generated/dataModel";
import { useCallback, useEffect, useReducer, useState } from "react";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { useOptionalConsoleData } from "../../../ConsoleDataContext";
import { MCP_ENDPOINT } from "../../../placeholderData";
import { requestAuthority } from "../../../settings/organization/projectAuthority";
import { readSeatData } from "../../../settings/organization/useSeatSettings";
import { selectedContext } from "../../../types";
import { areasFolderNow } from "../../jobIcons/jobFoldersNow";
import { pageCacheGeneration } from "../pageCache";
import type { LeadChart } from "./projectLeads";

export type LeadChartRead = () => Promise<LeadChart>;

/** How the open workspace's chart is read; undefined in a demo, for a visitor and in a personal workspace. */
export function useLeadChartRead(workspaceId: string | null | undefined, visitor: boolean): LeadChartRead | undefined {
  const data = useOptionalConsoleData();
  const mint = useConsoleGrant();
  const current = data === null ? null : selectedContext(data);
  const slug = current === null || visitor || data?.demo === true || current.id !== workspaceId || current.kind === "personal" ? null : current.slug;
  const read = useCallback<LeadChartRead>(async () => {
    const id = workspaceId as Id<"workspaces">;
    const body = await requestAuthority({
      url: `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(slug ?? "")}/files/project-authority`,
      workspaceId: id,
      // `seats` is what says where the Areas folder is when nobody has opened the folder holding it; without it, every
      // position in such a workspace would hold no area.
      request: { action: "chart", seats: true },
      token: async (refresh) => (await mint({ workspaceId: id }, refresh)).accessToken,
    });
    const { chart, areasRoot } = readSeatData(body);
    return { positions: chart.positions, root: areasRoot ?? areasFolderNow() };
  }, [workspaceId, slug, mint]);
  return slug === null ? undefined : read;
}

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
        // The last chart read stands; with none, the list is drawn whole and offers no Lead menu.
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
