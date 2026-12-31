import { SCENE_SOUND_LEAF } from "@context/shared/src/sceneSounds";
import { useCallback, useRef } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import { noteFiles } from "./gatewayNoteIcon";
import { dataUrlFor } from "./imageBytes";

type Read = (args: { workspaceId: Id<"workspaces">; notePath: string; leaf: string }) => Promise<{ bytes: ArrayBuffer; contentType: string }>;

/** The gateway's whole answer, bytes included, or Convex is asked: as long as a note's read is given. */
const GATEWAY_MS = 20_000;

/**
 * A picture a note names, read through the note, as a `src`; `null` when it can't be read. The gateway first
 * (`/files/attachment`, judged by the note as the workspace's object has it), `action` (`files.readNoteImage`) for
 * whatever it does not answer. Convex reads the note before the picture, and since its copy of the tree stopped it has no note made
 * since, so a picture in a new note was drawn as missing (2026-12-30). One identity for as long as the screen is up,
 * since effects list it.
 */
export function useReadNoteImage(action: Read) {
  const mint = useConsoleGrant();
  const now = useRef({ action, mint });
  now.current = { action, mint };
  return useCallback(async (workspaceId: Id<"workspaces">, notePath: string, leaf: string): Promise<string | null> => {
    const slow = new AbortController();
    const deadline = setTimeout(() => slow.abort(), GATEWAY_MS);
    try {
      let refused = false;
      // Scene sounds have their own note check. The attachment gateway does not handle them.
      const picture = SCENE_SOUND_LEAF.test(leaf) ? null : await noteFiles(MCP_ENDPOINT, async (refresh) => (await now.current.mint({ workspaceId }, refresh)).accessToken, () => { refused = true; })?.read(notePath, leaf, slow.signal);
      // The attachment route deliberately also returns 404 when access is denied.
      if (refused) return null;
      // Only a picture is served as what it is; a sound or a file is Convex's to name, as it was.
      if (picture?.type.startsWith("image/")) return dataUrlFor(await new Response(picture).arrayBuffer(), picture.type);
      const read = await now.current.action({ workspaceId, notePath, leaf });
      return dataUrlFor(read.bytes, read.contentType);
    } catch {
      return null;
    } finally {
      clearTimeout(deadline);
    }
  }, []);
}
