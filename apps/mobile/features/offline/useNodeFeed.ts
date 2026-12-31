import { useEffect, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { mirrorSupported } from "./mirrorStore";
import { objectHeads } from "./objectHeads";
import { useReachability } from "./reachability";
import { useConsoleGrant } from "../agent/useConsoleGrant";
import { gatewayOriginFrom } from "../meetings/gateway";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { openObjectTree } from "../console/files/fileBrowser/objectTree";

/**
 * The live head of each context, for a device that keeps a copy.
 *
 * **From the workspace's object** (decided by the owner, 2026-11-06: nothing about a note waits on the control plane,
 * and the object pushes changes rather than anybody polling; `objectHeads.ts`). The object sends a head over its tree
 * socket that moves when anything this person may see there changes, a note's text and so its mail included, and
 * `useMirrorSync` catches up on that. A context whose object sends none has no token, and keeps the timed pass.
 *
 * A browser tab keeps no copy, so it subscribes to nothing: its sidebar is already live (`useLiveTree`).
 */
export function useNodeFeed(workspaceIds: readonly string[] | undefined): ReadonlyMap<string, string> {
  const supported = mirrorSupported();
  const key = supported ? [...(workspaceIds ?? [])].sort().join(",") : "";
  const [fromObject, setFromObject] = useState<ReadonlyMap<string, string>>(new Map());

  const reachability = useReachability();
  const mint = useConsoleGrant();
  const gatewayOrigin = gatewayOriginFrom(MCP_ENDPOINT);
  const online = reachability === "online";
  useEffect(() => {
    if (key === "" || !online || gatewayOrigin === null) return;
    const heads = objectHeads(
      ({ workspaceId, ...events }) =>
        openObjectTree({
          ...events,
          gatewayOrigin,
          token: async (refresh) => (await mint({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken,
        }),
      (workspaceId, head) => {
        setFromObject((held) => {
          if ((held.get(workspaceId) ?? null) === head) return held;
          const next = new Map(held);
          if (head === null) next.delete(workspaceId);
          else next.set(workspaceId, head);
          return next;
        });
      },
    );
    heads.follow(key.split(","));
    return () => {
      heads.close();
      setFromObject(new Map());
    };
  }, [key, online, gatewayOrigin, mint]);
  return fromObject;
}
