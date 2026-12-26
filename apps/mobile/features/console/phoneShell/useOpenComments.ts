import { useMemo } from "react";
import { useNoteBarPresence } from "../presence/noteBarPresence";
import type { ConsoleData } from "../types";
import { openThreads } from "./noteThreads";

/** How many unresolved comments the open note has, for the key that opens its tools. */
export function useOpenComments(data: ConsoleData): number {
  const presence = useNoteBarPresence();
  const text = presence?.collaboration?.text ?? data.files.editor.draft;
  return useMemo(() => openThreads(text).length, [text]);
}
