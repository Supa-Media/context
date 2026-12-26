import { createContext, useContext, useSyncExternalStore } from "react";
import { folderLabel, parentPath } from "../files/paths";
import { changedWords } from "./when";

/** "projects / harbor-refit · Changed today, 1:05 PM": where the open note is kept, and when it last changed. */
export function noteLine(path: string, changedAt: number | undefined, now: number): string {
  const folder = parentPath(path);
  const where = folder === "" ? "" : folder.split("/").map(folderLabel).join(" / ");
  return [where, changedAt === undefined ? "" : changedWords(changedAt, now)].filter(Boolean).join(" · ");
}

/** That line for the note the phone shell has open, for the note's own details line to begin with; `null` anywhere else. */
const NoteLineContext = createContext<string | null>(null);
export const NoteLineProvider = NoteLineContext.Provider;
export const useNoteLine = () => useContext(NoteLineContext);

/** How far down a note is scrolled before its name is under the bar, and the bar says it instead (pt). */
const NAME_GONE_AT = 70;

let gone = false;
const hearing = new Set<() => void>();

/** The open note is scrolled to `y`. */
export function noteScrolled(y: number): void {
  if (y > NAME_GONE_AT === gone) return;
  gone = !gone;
  for (const each of hearing) each();
}

const hear = (then: () => void) => {
  hearing.add(then);
  return () => void hearing.delete(then);
};

/** Whether the open note's own name has scrolled away. */
export const useNameGone = () => useSyncExternalStore(hear, () => gone, () => false);
