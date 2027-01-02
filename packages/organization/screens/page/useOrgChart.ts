import { errorWords, type Id, MCP_ENDPOINT, useConsoleGrant } from "@context/organization/host/start";
import { useCallback, useEffect, useRef, useState } from "react";
import { positionsFrom, requestAuthority, type Position } from "@context/organization/host/approvals";

/**
 * What the Org chart page knows: nothing yet, the chart, or why it could not be read. Read-only: the page asks the
 * gateway's project authority door for `chart`, the same read Settings → Organization makes, and never writes.
 */
export type OrgChartState =
  | { kind: "loading" }
  | { kind: "ready"; positions: Position[]; version: number }
  | { kind: "failed"; said: string };

export function useOrgChart(workspaceId: string, slug: string | undefined): { state: OrgChartState; reload: () => void } {
  const mint = useConsoleGrant();
  const [state, setState] = useState<OrgChartState>({ kind: "loading" });
  const [round, setRound] = useState(0);
  const live = useRef(0);
  useEffect(() => {
    if (slug === undefined) return;
    const ask = ++live.current;
    const url = `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(slug)}/files/project-authority`;
    requestAuthority({
      url,
      workspaceId,
      request: { action: "chart" },
      token: async (refresh) => (await mint({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken,
    })
      .then((body) => {
        if (ask !== live.current) return;
        const read = positionsFrom(body);
        setState(read === null ? { kind: "failed", said: "The workspace returned an unreadable chart." } : { kind: "ready", ...read });
      })
      .catch((issue: unknown) => {
        if (ask !== live.current) return;
        setState({ kind: "failed", said: errorWords(issue, "The chart couldn’t be read.") });
      });
  }, [workspaceId, slug, mint, round]);
  const reload = useCallback(() => {
    setState((now) => (now.kind === "failed" ? { kind: "loading" } : now));
    setRound((n) => n + 1);
  }, []);
  return { state, reload };
}
