import { errorWords } from "../files/browser/errorWords";
import type { Id } from "@context/convex/_generated/dataModel";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import { requestAuthority, type Position } from "../settings/organization/projectAuthority";

/**
 * What the Org chart page knows: nothing yet, the chart, or why it could not be read. Read-only: the page asks the
 * gateway's project authority door for `chart`, the same read Settings → Organization makes, and never writes.
 */
export type OrgChartState =
  | { kind: "loading" }
  | { kind: "ready"; positions: Position[]; version: number }
  | { kind: "failed"; said: string };

/** The positions out of a `chart` answer, or null when the answer is not one. A workspace with no chart has none. */
export function positionsFrom(body: unknown): { positions: Position[]; version: number } | null {
  if (!body || typeof body !== "object") return null;
  const { chart, version } = body as { chart?: unknown; version?: unknown };
  if (!Number.isInteger(version)) return null;
  if (chart === null) return { positions: [], version: version as number };
  const raw = (chart as { positions?: unknown } | undefined)?.positions;
  if (!Array.isArray(raw)) return null;
  const positions: Position[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { id, title, parent, actor, kind, areas, metrics } = item as Record<string, unknown>;
    if (typeof id !== "string" || id === "") continue;
    positions.push({
      id,
      ...(typeof title === "string" ? { title } : {}),
      parent: typeof parent === "string" ? parent : null,
      actor: typeof actor === "string" ? actor : null,
      kind: typeof kind === "string" ? kind : "human",
      areas: Array.isArray(areas) ? areas.filter((area): area is string => typeof area === "string") : [],
      ...(Array.isArray(metrics) ? { metrics: metrics.filter((m): m is string => typeof m === "string") } : {}),
    });
  }
  return { positions, version: version as number };
}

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
