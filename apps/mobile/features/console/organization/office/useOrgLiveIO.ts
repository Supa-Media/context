/**
 * How the office asks the gateway for the org: the live office and a past window, for the session's own workspace
 * only (the gateway refuses another), with the console's grant. Undefined where there is nothing to ask: no
 * workspace open, another workspace than the session's, or a demo.
 */
import type { Id } from "@context/convex/_generated/dataModel";
import { useMemo } from "react";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { useOptionalConsoleData } from "../../ConsoleDataContext";
import { MCP_ENDPOINT } from "../../placeholderData";
import { cloudContext } from "../../cloudId";
import type { OrgLiveSnapshot } from "./officeModel";
import type { OrgReplay } from "./officeReplay";
import { askOrgLive, askOrgReplay, orgLiveUrl } from "./orgLiveClient";

export interface OrgLiveIO {
  live(): Promise<OrgLiveSnapshot | null>;
  replay(from: number, to: number): Promise<OrgReplay | null>;
}

export function useOrgLiveIO(workspaceId: string | null | undefined): OrgLiveIO | undefined {
  const data = useOptionalConsoleData();
  const mint = useConsoleGrant();
  const current = data === null ? null : cloudContext(data);
  const url = current === null || data?.demo === true || workspaceId == null || current.id !== workspaceId ? null : orgLiveUrl(MCP_ENDPOINT, current.slug);
  return useMemo(() => {
    if (url === null || workspaceId == null) return undefined;
    const id = workspaceId as Id<"workspaces">;
    const token = async (refresh: false | { rejected: string }) => (await mint({ workspaceId: id }, refresh)).accessToken;
    return {
      live: () => askOrgLive({ url, workspaceId, token }),
      replay: (from, to) => askOrgReplay({ url, workspaceId, from, to, token }),
    };
  }, [url, workspaceId, mint]);
}
