import { useEffect, useRef, useState } from "react";
import { opensAsDocument } from "../../files/paths";
import type { FileEntry } from "../../files/types";

/** The selection is a note still being read. `opening` also names a folder whose listing is not loaded, which is not one. */
function noteOnItsWay(opening: string | null, selectedPath: string | null): boolean {
  return opening !== null && opening === selectedPath && opensAsDocument(opening);
}

/**
 * What the region draws while the next page is on its way.
 *
 * Dev, 2026-12-21, reversing the owner's 2026-09-28 rule quoted below: a note
 * is never held for. The region moves to the note at once and draws
 * `NoteLoading` until the editor holds it, so neither the last note nor Notes
 * home stays up while it is read. What follows is the history of the rule;
 * it now applies only to a folder page waiting to arrive whole.
 *
 * Owner, 2026-09-28: "loading a page first shows a blank page before actually
 * loading … we keep the preview of the currently loaded note until the note
 * we are going to is fully ready to be switched." The selection moves the
 * moment somebody presses a row or a link — the tab, the address and the
 * guard all need it to — but the note's body is a Convex read away, and until
 * it lands there were two ways to draw the gap, both wrong:
 *
 *  - a note no listing names yet (a link, a tab, anything on a phone, which
 *    has no tree) had no entry, so the region drew **nothing**;
 *  - a note its folder page or the tree does name had an entry, so the region
 *    drew **the editor, empty**, with its placeholder, when the previous page
 *    was a folder.
 *
 * So while an open is in flight the region keeps drawing what it drew last,
 * and swaps in one commit when the editor holds the note (`opening` clears in
 * the same batch as `opened`). A failed read clears `opening` too, and then
 * the region moves on to the selection and the notice explaining it, exactly
 * as before.
 */
export function shownEntry({
  target,
  held,
  selectedPath,
  opening,
  editorPath,
  waiting = false,
}: {
  /** What the selection names, as `entryAt` answers it. */
  target: FileEntry | null;
  /**
   * What was drawn last while nothing was on its way, in this context: `null`
   * is the page with nothing selected (a phone's Home), and `undefined` is
   * nothing drawn yet, which holds nothing.
   */
  held: FileEntry | null | undefined;
  selectedPath: string | null;
  opening: string | null;
  editorPath: string | null;
  /**
   * The selection is a page whose reads have not all landed yet — a folder
   * page without its front note, notes and words (`folderPageReady`). Held
   * like a note on its way, so it arrives whole rather than in three steps.
   */
  waiting?: boolean;
}): FileEntry | null {
  /*
    A note is never held for (Dev, 2026-12-21: "i hate the fact that it still renders the previous note for a split
    second even though ive clicked on another note", and a link that showed Notes home for four seconds before the
    note). The region moves to the note at once and draws `NoteLoading` until the editor holds it, which is the
    empty-editor problem this was written for solved the other way. Folder pages still wait to arrive whole.
  */
  if (!waiting && noteOnItsWay(opening, selectedPath)) return target;
  const arriving = waiting || (opening !== null && opening === selectedPath && editorPath !== selectedPath);
  if (!arriving || held === undefined || selectedPath === null) return target;
  // Home stays while the folder opened from it is read (owner, 2026-10-16).
  if (held === null) return null;
  if (held.path === selectedPath) return target;
  /*
    A held note is only worth keeping while the editor still holds it. Drawn
    against any other editor state it is the empty editor this exists to
    avoid, under the wrong name.
  */
  if (held.kind === "file" && editorPath !== held.path) return target;
  return held;
}

/** How long a folder page may keep the last page on screen while its reads land: past it, it draws what it has. */
export const PAGE_WAIT_MS = 1200;

export interface ShownEntry {
  /** What the region draws. */
  readonly entry: FileEntry | null;
  /** The page drawn is the last one, kept while `selectedPath` is read. */
  readonly holding: boolean;
}

export function useShownEntry({
  target,
  contextId,
  selectedPath,
  opening,
  editorPath,
  waiting = false,
}: {
  target: FileEntry | null;
  /** The context the browser is on; nothing is held across a switch. */
  contextId: string | null;
  selectedPath: string | null;
  opening: string | null;
  editorPath: string | null;
  /** See `shownEntry`. Given up on after `PAGE_WAIT_MS`, so a slow read never strands the last page. */
  waiting?: boolean;
}): ShownEntry {
  const last = useRef<{ contextId: string | null; entry: FileEntry | null } | null>(null);
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  const waitingNow = waiting && selectedPath !== null && gaveUp !== selectedPath;
  useEffect(() => {
    if (!waitingNow || selectedPath === null) return;
    const timer = setTimeout(() => setGaveUp(selectedPath), PAGE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waitingNow, selectedPath]);
  const held = last.current !== null && last.current.contextId === contextId ? last.current.entry : undefined;
  const shown = shownEntry({ target, held, selectedPath, opening, editorPath, waiting: waitingNow });
  /*
    Remembered during render, like `editorRef`: what is remembered is exactly
    what this render draws, so the next render holds the page that is on the
    glass rather than one an effect caught a commit late.
  */
  last.current = { contextId, entry: shown };
  // A note on its way is never held for (see `shownEntry`), so nothing is "holding" for it either.
  const arriving = waitingNow || (opening !== null && opening === selectedPath && editorPath !== selectedPath);
  const holding = (waitingNow || !noteOnItsWay(opening, selectedPath)) && arriving && held !== undefined && selectedPath !== null && (shown === null || shown.path !== selectedPath);
  return { entry: shown, holding };
}
