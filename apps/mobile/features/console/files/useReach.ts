/** What `throughReach` needs of the console: this person's grants and, for the pinned workspace, their workspaces. */

import { useMemo, useRef } from "react";
import { useConvex } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import type { ReachDeps } from "./pinnedReach";
import { myWorkspaces } from "./readRoute";

/** One object for the caller's whole life, so what lists it never re-runs because a grant minter was rebuilt. */
export function useReach(): ReachDeps {
  const now = { client: useConvex(), mintGrant: useConsoleGrant() };
  const latest = useRef(now);
  latest.current = now;
  return useMemo(
    () => ({
      get key() {
        return latest.current.client;
      },
      mint: async (workspaceId, refresh) => (await latest.current.mintGrant({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken,
      workspaces: () => myWorkspaces(latest.current.client),
    }),
    [],
  );
}
