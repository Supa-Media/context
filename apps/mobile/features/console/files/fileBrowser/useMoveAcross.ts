import { useCallback } from "react";
import { MCP_ENDPOINT } from "../../placeholderData";
import { deviceCode } from "../device/deviceCodeEntry";
import { relayedNotes } from "../device/relayedNotes";
import { useReach } from "../useReach";
import { listFolder } from "./listFolder";
import { moveAcross, type AcrossEnd } from "./moveAcross";

/** Where a note goes when a computer keeps one of the two workspaces: the folders there, and the move itself. */
export function useMoveAcross() {
  const reach = useReach();
  const foldersAcross = useCallback(
    async (workspaceId: string, path: string, local: boolean) => {
      if (!local) return await listFolder({ reach, endpoint: MCP_ENDPOINT, workspaceId, path });
      const door = relayedNotes(MCP_ENDPOINT, (refresh) => reach.mint(workspaceId, refresh), globalThis.fetch);
      return await (await deviceCode()).deviceFiles(workspaceId, door).listFiles({ path });
    },
    [reach],
  );
  const moveNote = useCallback(
    (cloud: string, from: AcrossEnd, to: AcrossEnd) => moveAcross(reach, MCP_ENDPOINT, cloud, from, to),
    [reach],
  );
  return { foldersAcross, moveNote };
}
