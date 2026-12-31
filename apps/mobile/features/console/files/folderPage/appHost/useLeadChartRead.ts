/** How the Projects page reads the org chart: the read the Org page makes, lent to it (`FolderPageHost.leadChart`). */

import type { Id } from "@context/convex/_generated/dataModel";
import type { LeadChart } from "@context/sdk/folder";
import { useCallback } from "react";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { useOptionalConsoleData } from "../../../ConsoleDataContext";
import { MCP_ENDPOINT } from "../../../placeholderData";
import { requestAuthority } from "../../../settings/organization/projectAuthority";
import { readSeatData } from "../../../settings/organization/useSeatSettings";
import { selectedContext } from "../../../types";
import { areasFolderNow } from "../../jobIcons/jobFoldersNow";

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
