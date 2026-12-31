import { useEffect, useMemo, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { useApproveOwnMachine } from "../../meetings/components/ThisMachineCard";
import { postWithGrant } from "../../offline/folderTransport";
import { MCP_ENDPOINT } from "../placeholderData";
import { heldBy, readServers, serverDoor, type HostingServer, type KnownServer, type ServerDoor, type ServerSend } from "./serverDoor";

/** A step of a big move copies for up to a minute and a half before it answers. */
const LONGEST_STEP_MS = 120_000;

/**
 * The owner's servers and what each says of `hosted`, read when its hosting page opens and again when `again` changes.
 * `null`, for anybody who may not move it, reads nothing.
 */
export function useHostingServers(hosted: string | null, workspaces: readonly string[], again: unknown): {
  servers: readonly KnownServer[];
  through: (server: HostingServer) => ServerDoor;
} {
  const mint = useConsoleGrant();
  const approve = useApproveOwnMachine();
  const [found, setFound] = useState<{ hosted: string; servers: readonly KnownServer[] }>();
  const send = useMemo<ServerSend>(() => async (path, body) => {
    const workspaceId = body.workspaceId as Id<"workspaces">;
    const answer = await postWithGrant({
      url: `${new URL(MCP_ENDPOINT).origin}${path}`,
      token: async (refresh) => (await mint({ workspaceId }, refresh)).accessToken,
      body: JSON.stringify(body),
      timeoutMs: LONGEST_STEP_MS,
    });
    if (answer?.status !== 200) throw new Error("Not answered");
    return answer.body;
  }, [mint]);

  const all = workspaces.join(" ");
  useEffect(() => {
    if (hosted === null) return;
    let active = true;
    const show = (servers: readonly KnownServer[]) => { if (active) setFound({ hosted, servers }); };
    void readServers(all.split(" ").filter(Boolean), send).then(async (servers) => {
      // The names first: what each one holds takes a round trip to it.
      show(servers);
      show(await Promise.all(servers.map(async (server) => ({ ...server, ...(server.online ? await heldBy(server, hosted, send) : null) }))));
    });
    return () => { active = false; };
  }, [again, all, hosted, send]);

  const through = useMemo(() => {
    const doors = new Map<string, ServerDoor>();
    return (server: HostingServer): ServerDoor => {
      const door = doors.get(server.id) ?? serverDoor(server, {
        send,
        yes: async (requestId, id) => (await approve({ requestId, hosting: id as Id<"workspaces"> })).redirectTo,
      });
      doors.set(server.id, door);
      return door;
    };
  }, [approve, send]);
  return { servers: found !== undefined && found.hosted === hosted ? found.servers : NONE, through };
}

const NONE: readonly KnownServer[] = [];
