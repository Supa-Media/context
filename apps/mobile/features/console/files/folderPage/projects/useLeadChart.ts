/**
 * The org chart behind the Projects List's Lead menu (`projectLeads.ts`): the read the Org page makes, asked once each
 * time the Projects folder opens. The chart last read is kept for the session, so coming back draws the menu at once
 * while the fresh one is on its way. A workspace with no chart, or a reader it is not shown to, has no Lead menu.
 */

import type { Id } from "@context/convex/_generated/dataModel";
import { useCallback, useEffect, useState } from "react";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { useOptionalConsoleData } from "../../../ConsoleDataContext";
import { MCP_ENDPOINT } from "../../../placeholderData";
import { requestAuthority } from "../../../settings/organization/projectAuthority";
import { readSeatData } from "../../../settings/organization/useSeatSettings";
import { selectedContext } from "../../../types";
import { areasFolderNow } from "../../jobIcons/jobFoldersNow";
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
      request: { action: "chart", seats: true },
      token: async (refresh) => (await mint({ workspaceId: id }, refresh)).accessToken,
    });
    const { chart, areasRoot } = readSeatData(body);
    return { positions: chart.positions, root: areasRoot ?? areasFolderNow() };
  }, [workspaceId, slug, mint]);
  return slug === null ? undefined : read;
}

const kept = new Map<string, LeadChart>();

/** `known`: the read has answered or failed, or there is nothing to ask. */
export function useLeadChart(read: LeadChartRead | undefined, workspaceId: string | null, enabled: boolean): { chart: LeadChart | null; known: boolean } {
  const asking = enabled && read !== undefined && workspaceId !== null;
  const [answer, setAnswer] = useState<{ workspaceId: string; chart: LeadChart | null } | null>(null);
  useEffect(() => {
    if (!asking) return;
    let current = true;
    read().then(
      (chart) => {
        kept.set(workspaceId, chart);
        if (current) setAnswer({ workspaceId, chart });
      },
      // The last chart read stands; with none, the list is drawn whole and offers no Lead menu.
      () => current && setAnswer({ workspaceId, chart: kept.get(workspaceId) ?? null }),
    );
    return () => void (current = false);
  }, [asking, read, workspaceId]);
  if (!asking) return { chart: null, known: true };
  if (answer !== null && answer.workspaceId === workspaceId) return { chart: answer.chart, known: true };
  const chart = kept.get(workspaceId) ?? null;
  return { chart, known: chart !== null };
}

/** For tests: forget the charts read. */
export function forgetLeadCharts(): void {
  kept.clear();
}
