/**
 * The words typed a moment ago in a note that is about to leave, to be written into it first (`useDestroy.ts`,
 * `useMoveAcross.ts`). Null where there are none, or where the note is typed in live: its room saves those.
 */
import type { EditorState } from "../editor";
import { typedOn, type WriteHeld } from "./useFollowRename";

export function leavingWords(shown: EditorState, path: string, live: ReadonlySet<string>) {
  return shown.path !== null && (shown.path === path || shown.path.startsWith(`${path}/`)) && !shown.readOnly &&
      (shown.status === "dirty" || shown.status === "saving") && !live.has(shown.path)
    ? { path: shown.path, text: shown.draft, on: typedOn(shown, shown.path, shown.path) }
    : null;
}

/** Writes them. Throws where they could not be: the words stay with the note, which then stays too. */
export async function writeLeavingWords(typed: ReturnType<typeof leavingWords>, writeHeld: WriteHeld): Promise<void> {
  const unwritten = typed === null ? null : await writeHeld(typed.path, typed.text, typed.on);
  // One that is gone already is for the step that follows to answer.
  if (unwritten !== null && unwritten.code !== "FILE_NOT_FOUND") throw new Error("The words could not be saved first.");
}
