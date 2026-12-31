import { useCallback } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { copyDeferred } from "../../design/clipboard";
import { trackButton } from "../../observability/client";
import { selectedContext, type ConsoleData } from "../types";
import { useReadNote } from "./useReadNote";

/**
 * Copy a file's whole stored text: a note's Markdown, a sheet's CSV, a history file's JSON. The ••• sheet's Copy
 * text (`NoteActionsSheet`) and the pointer header's copy button (`BrowseNoteHead`) both run this, so the two copy
 * the same thing and say the same thing.
 *
 * The text is read as Download reads it (`useRowCommands` `download`), the stored source rather than the rendered
 * view. `copyDeferred` keeps Safari's clipboard inside the press. Answers whether the copy happened.
 */
export function useCopyNoteText(data: ConsoleData): (path: string) => Promise<boolean> {
  const readNote = useReadNote({ peek: true });
  const workspaceId = data.selectedContextId;
  const { readRaw, say } = data.files;
  const local = selectedContext(data)?.hosting === "local";
  return useCallback(
    async (path: string) => {
      if (workspaceId === null) return false;
      trackButton("copy_text");
      const { ok } = await copyDeferred(async () => {
        try {
          // Read by the browser that opened it: a workspace on this Mac has no other way to be read.
          if (local) return (await readRaw(path))?.text ?? null;
          return (await readNote({ workspaceId: workspaceId as Id<"workspaces">, path })).text;
        } catch {
          return null;
        }
      });
      say(ok ? "Text copied." : "Couldn't copy the text.");
      return ok;
    },
    [local, readNote, readRaw, workspaceId, say],
  );
}
