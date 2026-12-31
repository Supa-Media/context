import { isMarkdown, restoreTargetFor } from "../files/paths";
import { chipsFit } from "../files/noteEditor/chips/chipModel";
import type { MenuItem } from "../files/menuItem";
import type { FileEntry } from "../files/types";
import { isSheetPath } from "@context/shared/src/fileKinds.cjs";

/**
 * A note's actions: what ••• offers about the open note, on the phone's bar and on a pointer layout's (`NoteBar`).
 *
 * Approved by the owner on 2026-09-27 (the phone artboards, screen 7). iPhone
 * Safari has no right-click, and the note's verbs were reachable on a phone
 * only through a long press on its row in a folder listing — a row you cannot
 * see while you are reading the note. So the capsule at the top right carries
 * the read/edit toggle and a •••, and ••• raises this list as a bottom sheet
 * (the shared `Menu`, which is a sheet at phone width).
 *
 * **Nothing here is a new operation.** Every row is one the tree's and the
 * folder listing's menus already run, through the same `runMenuAction` and the
 * same dialogs (`ExplorerDialogs`, raised through the console's `barDialog`):
 * Share…, Rename, Move to…, and Archive. Copy link is the share sheet's own
 * Copy link (`copyShareLink`, the team link that grants nothing) for an owner,
 * and the homepage's copy-the-page-link for a visitor.
 *
 * Two rows on the artboard are not here, because nothing behind them exists to
 * reuse: **Comments (n)** — comments open from their highlight inside the
 * editor, which has no way in from outside it yet — and **History** — the
 * console keeps no per-note version history; Recent is the bottom bar's.
 *
 * **What a visitor sees is decided by permission, not by a second list.** A
 * visitor's edits stay in their tab, so they may rename and move there, and
 * copy the page's link; they have no workspace to share into and no archive.
 */
export type NoteActionId = "newNote" | "search" | "read" | "pageText" | "share" | "rename" | "moveTo" | "addProperty" | "copyText" | "subscribe" | "copyLink" | "archive" | "restore";

export interface NoteActionContext {
  /** The note or folder that is open. */
  entry: FileEntry;
  canEdit: boolean;
  /** Owner-only: the share sheet, and the team link Copy link copies. */
  canShare: boolean;
  /** False for a note on a Mac: a link would open nothing. */
  linkable?: boolean;
  /** The homepage's visitor, whose Copy link copies the page's own address. */
  visitor: boolean;
  /**
   * Whether the note is being read rather than edited, for the sheet's first
   * row. Absent where there is no such row — the phone's note bar, which only
   * offers Share and Move.
   */
  reading?: boolean;
  /**
   * For a `.page.md` note drawn as a page: whether it is shown as its text
   * right now. The sheet then offers "Edit as text" or "View as page" in place
   * of reading mode and Add property, which a page has no use for.
   */
  pageAsText?: boolean;
  /**
   * Whether the reader is subscribed to the note's comments (projects/doc-collaboration, part 1), the bell of the
   * wide head's icon row; absent, and no row, until the comments door says where they stand.
   */
  subscribed?: boolean;
  /** Share is a button in the bar this menu opens from, so it is not also a row (`NoteBar`, `PhoneNoteBar`). */
  shareInBar?: boolean;
  /** The phone's, whose note has no bottom bar to hold the compose key (Quiet, 2026-12-22). */
  newNote?: boolean;
  /** The phone's, for the same reason: Search is one press from any list, and was none from an open note (SUPA-343). */
  search?: boolean;
}

export function noteActionItems({
  entry,
  canEdit,
  canShare,
  linkable = true,
  visitor,
  reading,
  pageAsText,
  subscribed,
  shareInBar = false,
  newNote = false,
  search = false,
}: NoteActionContext): MenuItem<NoteActionId>[] {
  const writable = canEdit && !entry.readOnly;
  const archived = restoreTargetFor(entry.path) !== null;
  const items: MenuItem<NoteActionId>[] = [];

  if (newNote && canEdit) items.push({ id: "newNote", label: "New note", testID: "note-action-new" });
  if (search) items.push({ id: "search", label: "Search", testID: "note-action-search" });

  /*
    Reading mode, first of the note's own. It was an eye in the top bar beside •••; the owner's
    redesign of that bar (2026-10-13) found it the least important button
    there, so it is a row now, on a pointer layout too since 2026-12-22. Any note can be read, a read-only one included,
    so it has no permission to check. Named as the act, as the eye's label was.
  */
  const page = pageAsText !== undefined && entry.kind === "file";
  if (page) {
    items.push({ id: "pageText", label: pageAsText ? "View as page" : "Edit as text", testID: "note-action-page-text" });
  } else if (reading !== undefined && entry.kind === "file") {
    items.push({
      id: "read",
      label: reading ? "Edit this note" : "Read this note",
      testID: "note-action-read",
    });
  }

  if (!shareInBar && !visitor && canShare && !entry.readOnly) {
    items.push({ id: "share", label: "Share…", testID: "note-action-share" });
  }
  if (writable) {
    items.push({ id: "rename", label: "Rename", testID: "note-action-rename" });
    items.push({ id: "moveTo", label: "Move to…", testID: "note-action-move" });
  }
  /*
    Add property: the way in for a loose note, which draws no chips over its
    name on a phone (owner, 2026-10-18, board A of `loose-note-chips`). It
    opens the note's Properties card on its Add row (`addPropertyAsk.ts`).
  */
  if (!page && !visitor && writable && entry.kind === "file" && isMarkdown(entry.path) && chipsFit(entry.path)) {
    items.push({ id: "addProperty", label: "Add property", testID: "note-action-add-property" });
  }
  /*
    Copy text: the whole file on the clipboard, Markdown or not, a read-only
    one included (owner, 2026-11-04: "something that is needed for every file,
    md and the json alike is a copy text option in the menu"). A read, so it
    asks no permission beyond opening the file; a visitor's page has its own
    copy in the browser.
  */
  if (!visitor && entry.kind === "file") {
    items.push({ id: "copyText", label: "Copy text", testID: "note-action-copy-text" });
  }
  // Subscribe to comments: the bell's row, for any note the reader opens, never a sheet or an archived note.
  if (!visitor && subscribed !== undefined && entry.kind === "file" && !archived && !isSheetPath(entry.path)) {
    items.push({ id: "subscribe", label: subscribed ? "Subscribed to comments" : "Subscribe to comments", testID: "note-action-subscribe" });
  }
  if (visitor || (canShare && linkable)) {
    items.push({ id: "copyLink", label: "Copy link", testID: "note-action-copy-link" });
  }
  if (!visitor && writable) {
    items.push(
      archived
        ? { id: "restore", label: "Restore", separatorBefore: true, testID: "note-action-restore" }
        : {
            id: "archive",
            label: "Move to archive",
            danger: true,
            separatorBefore: true,
            testID: "note-action-archive",
          },
    );
  }
  return items;
}
