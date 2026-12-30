import { useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useMemo } from "react";
import { EMPTY_QUERY_SPEC } from "../../../querySpec";
import type { ConsoleData } from "../../../types";
import { hubFrom, type HubMember } from "../mapHub";
import type { MapHub } from "../types";

/**
 * The all-workspaces hub for the map, or null when it is not drawn (one
 * workspace, the demo, the screenshot fixture). Reuse the selected workspace's
 * live member topic. Ask only for other memberships while the map is open.
 * The pinned visitor workspace has no membership to read.
 */
export function useMapHub(
  data: ConsoleData,
  enabled: boolean,
  working: ReadonlyArray<{ name: string; bot?: string; workspaceId?: string }>,
): MapHub | null {
  const ids = useMemo(() => enabled ? data.contexts.filter(c => !c.pinned).map(c => c.id) : [], [enabled, data.contexts]);
  const selected = data.selectedContextId;
  const key = ids.filter(id => id !== selected).join(",");
  const spec = useMemo<RequestForQueries>(() => {
    if (key === "") return EMPTY_QUERY_SPEC;
    const out: RequestForQueries = {};
    for (const id of key.split(",")) {
      out[id] = { query: api.functions.workspaces.listMembers, args: { workspaceId: id as Id<"workspaces"> } };
    }
    return out;
  }, [key]);
  const results = useQueries(spec);
  // `useQueries` and the console hand back new objects every render; the map
  // redraws its whole model when this changes, so it changes only when what
  // it says does.
  const members = new Map<string, HubMember[]>();
  for (const id of ids) {
    if (id === selected) {
      if (!data.members.loading && !data.members.failure) members.set(id, data.members.members);
      continue;
    }
    const rows = results[id];
    if (Array.isArray(rows)) members.set(id, rows as HubMember[]);
  }
  const hub = enabled ? hubFrom({ contexts: data.contexts, members, working }) : null;
  const said = JSON.stringify(hub);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => hub, [said]);
}
