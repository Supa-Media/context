/**
 * What a menu item *does*, in one place.
 *
 * `menu.ts` says what to offer and this says what happens when it is chosen.
 * They are deliberately two modules: the first is a pure list and the second
 * reaches a `FileBrowser`, and keeping the split means the question "is Archive
 * offered here?" and the question "what does Archive do?" can each be answered
 * without reading the other.
 *
 * ## Why this is not a method on `Explorer`
 *
 * It was one, and for as long as it was, the tree was the only surface in the
 * console where a right-click did anything. The folder listing, the breadcrumb
 * and the tab strip each had the same items available to them through `menu.ts`
 * and no way to run them without copying a 90-line `switch` — which is how a
 * "Move to trash" that works in the tree and silently does nothing in the
 * folder view gets shipped.
 *
 * So the dispatcher takes its world as an argument. Everything it cannot do
 * itself — opening a path, raising a dialog, revealing a row, closing a tab —
 * arrives in `ActionContext`, and a surface that genuinely cannot do one of
 * those leaves it out rather than passing a no-op: `menu.ts` is then the thing
 * that must not offer the item, which is the rule that file already states
 * about `canEdit`.
 *
 * Nothing here imports React or react-native, so the whole dispatcher is
 * testable in plain node against a stub browser — the same reason every other
 * module in this folder is written this way.
 */

import { sortOfId } from "./menuSort";
import type { FileBrowser } from "./browser";
import type { MenuActionId, MenuTarget } from "./menu";
import type { QuickKind } from "./untitled";
import { parentPath, restoreTargetFor } from "./paths";
import type { Visibility } from "./types";
import type { UsageButton } from "@context/shared";
import { trackButton } from "../../observability/client";

/**
 * A question the console has raised and is waiting on an answer to.
 *
 * It lives here rather than in `Explorer.tsx` because it is this dispatcher's
 * *output*: nine of the items below do nothing but set one, and a type that
 * describes what a function returns belongs beside that function. `Explorer`
 * re-exports it so every existing importer is untouched.
 */
export type Dialog =
  /**
   * The phone's `+`, which is one key for everything somebody starts from the
   * console — a note, a drawing, a folder, a chat, a meeting. Only the folder
   * needs a name, so only the folder goes on to a prompt; see `CreatePrompt`.
   */
  | { kind: "create"; folder: string }
  | { kind: "newFolder"; folder: string }
  /** A quick note, table or drawing from Home where the Inbox is not this person's to write in (`NewNoteWhere`). */
  | { kind: "newNoteWhere"; make?: QuickKind }
  | { kind: "rename"; path: string }
  | { kind: "move"; path: string }
  | { kind: "archive"; path: string }
  /**
   * The tree's multi-selection, moved or archived as one. Separate kinds
   * rather than `path` widened to a list, so every existing arm that reads
   * `dialog.path` stays a single path by type.
   */
  | { kind: "moveMany"; paths: readonly string[] }
  | { kind: "archiveMany"; paths: readonly string[] }
  | { kind: "share"; path: string }
  /** A folder's tags (`TagsSheet`). */
  | { kind: "tags"; folder: string }
  /**
   * A folder's emoji icon, from a grid (`FolderIconDialog`). `anchor` when it
   * was raised by clicking the icon in the tree, so the picker opens there.
   */
  | { kind: "folderIcon"; path: string; anchor?: { x: number; y: number } }
  /** "Use this folder as…": a built-in job for the folder (`FolderJobDialog`). */
  | { kind: "folderJob"; path: string }
  /** "Add a folder" at the top of the workspace: its built-in folders, or one of the person's own. */
  | { kind: "addFolder" }
  /** Several picked rows' tags, from a phone's select bar (board 16). */
  | { kind: "tagsMany"; paths: readonly string[] }
  | null;

export interface ActionContext {
  files: FileBrowser;
  /** `@seyi`. The prefix of the addressable `@path` form. */
  contextLabel: string;
  /** Open a path in the pane. */
  select: (path: string) => void;
  setDialog: (dialog: Dialog) => void;
  writeClipboard: (text: string) => void;
  /**
   * Open a path in a tab that a subsequent click will not replace.
   *
   * Absent on a surface with no tabs, where `open` is the whole of what
   * opening means. `menu.ts` already withholds "Open in new tab" from touch,
   * so this is the second guard rather than the first.
   */
  openPinned?: (path: string) => void;
  /**
   * Put the file tree on a path — expand to it and select it.
   *
   * Absent where there is no tree to reveal into, which on this app is any
   * layout narrower than `frame.ts`'s pointer density.
   */
  reveal?: (path: string) => void;
  /**
   * What `path` would be visible to with no setting of its own.
   *
   * Used by `visibilityFollow`, which removes a note's exception by writing
   * the folder's own value back — see the case below for why that is the
   * expressible form of "stop having an opinion".
   */
  inheritedOf: (path: string) => Visibility;
  /** Pin to, or unpin from, this person's Home. Absent where there is no Home to pin to. */
  togglePin?: (path: string, kind: "note" | "folder") => void;
  /** Start picking rows on the folder page showing `folder`. Absent where the page cannot. */
  startSelect?: (folder: string) => void;
}

/**
 * The one path an action addresses, and the folder it acts inside.
 *
 * Derived rather than passed so that a caller cannot get the pair out of step:
 * "create inside this" is the folder itself for a folder row and the *parent*
 * for a note, and a surface that worked that out for itself would eventually
 * work it out differently.
 */
export interface ActionTarget {
  /** `""` is the context root. */
  path: string;
  /** Where a creation or a paste lands. */
  folder: string;
  kind: "file" | "folder";
}

/**
 * What this menu was opened on, as the dispatcher needs it — or `null` where
 * there is nothing single to act on.
 *
 * **A selection of several returns `null` on purpose.** Picking the first row
 * and acting on that would be the worst available behaviour — an "Archive 3
 * items" that archives one is the partial success `menu.ts`'s own header says
 * this menu exists to avoid. `runMenuAction` sends a selection to
 * `runSelectionAction` instead, which acts on every row or on none. A
 * selection of one is that row: `menu.ts` offers it the row's menu, so it has
 * to run the row's actions.
 */
export function actionTargetOf(target: MenuTarget): ActionTarget | null {
  switch (target.kind) {
    case "background":
      return { path: target.folder, folder: target.folder, kind: "folder" };
    case "crumb":
      return { path: target.folder, folder: target.folder, kind: "folder" };
    case "row":
    case "page": {
      const row = target.row;
      const kind = row.kind === "folder" ? ("folder" as const) : ("file" as const);
      return {
        path: row.path,
        folder: kind === "folder" ? row.path : parentPath(row.path),
        kind,
      };
    }
    case "selection":
      return target.rows.length === 1 ? actionTargetOf({ kind: "row", row: target.rows[0]! }) : null;
  }
}

/**
 * Run one menu item against several rows.
 *
 * Only the items `menu.ts` offers a selection have an arm here; everything
 * else is a no-op, never "the first row's" action. Each arm is one call that
 * takes every path — `moveMany`, `destroyMany` and the rest are one operation
 * with one Undo, where a loop over the single-path methods would be several
 * that supersede one another (`browser.ts` has the whole argument).
 */
function runSelectionAction(
  id: MenuActionId,
  paths: readonly string[],
  context: ActionContext,
): void {
  const { files } = context;
  switch (id) {
    case "moveTo":
      context.setDialog({ kind: "moveMany", paths });
      return;
    case "archive":
      context.setDialog({ kind: "archiveMany", paths });
      return;
    case "restore":
      files.restoreMany(paths);
      return;
    case "delete":
      files.destroyMany(paths);
      return;
    case "copyPath":
      context.writeClipboard(paths.join("\n"));
      return;
    default:
      return;
  }
}

/** The menu's verbs the Usage tab counts, by their fixed names. */
const MENU_BUTTONS: Partial<Record<MenuActionId, UsageButton>> = {
  newNote: "new_note",
  newDrawing: "new_drawing",
  newFolder: "new_folder",
  rename: "rename",
  moveTo: "move",
  duplicate: "duplicate",
  download: "download",
  share: "share_note",
  pin: "pin",
  archive: "archive",
  restore: "restore",
  delete: "delete",
  visibilityPrivate: "change_visibility",
  visibilityTeam: "change_visibility",
  visibilityFollow: "change_visibility",
};

/**
 * Run one menu item.
 *
 * Every arm is either a `FileBrowser` call, a dialog, or a callback the caller
 * supplied — there is no fourth kind, and nothing here decides *whether* an
 * action is allowed. That is `menu.ts`'s job on the way in and the server's on
 * the way out, and this sitting in between re-deciding it would make three
 * opinions where the product has two.
 */
export function runMenuAction(
  id: MenuActionId,
  target: MenuTarget,
  context: ActionContext,
): void {
  const button = MENU_BUTTONS[id];
  if (button !== undefined) trackButton(button);
  if (target.kind === "selection" && target.rows.length > 1) {
    runSelectionAction(
      id,
      target.rows.map((row) => row.path),
      context,
    );
    return;
  }
  const at = actionTargetOf(target);
  if (at === null) return;
  const { path, folder, kind } = at;
  const { files } = context;

  switch (id) {
    case "open":
      context.select(path);
      return;
    case "openInNewTab":
      // A plain open leaves a preview tab that the next click replaces; this is
      // the one that keeps it. Falls back to a plain open where there are no
      // tabs rather than doing nothing.
      if (context.openPinned !== undefined) context.openPinned(path);
      else context.select(path);
      return;
    case "revealInTree":
      // No tree on this layout is "nothing to reveal into", not an error. The
      // item is not offered there in the first place.
      context.reveal?.(path);
      return;
    /*
      Made, not asked about. Both of these used to raise `NamePrompt`, which put
      a modal and a text field in front of the one thing somebody wanted — and
      asked for the piece of information nobody has before they have written
      anything. The file arrives called `untitled-<date>` and takes its name
      from its own first heading. See `untitled.ts`.
    */
    case "pin":
    case "unpin":
      context.togglePin?.(path, kind === "folder" ? "folder" : "note");
      return;
    case "tags":
      context.setDialog({ kind: "tags", folder: path });
      return;
    case "setIcon":
      // Folders and notes (`iconGroup` offers it on nothing else).
      context.setDialog({ kind: "folderIcon", path });
      return;
    case "folderJob":
      context.setDialog({ kind: "folderJob", path });
      return;
    case "selectNotes":
      context.startSelect?.(path);
      return;
    case "newNote":
      files.createUntitled(folder, "note");
      return;
    case "newDrawing":
      files.createUntitled(folder, "drawing");
      return;
    case "newFolder":
      context.setDialog({ kind: "newFolder", folder });
      return;
    case "rename":
      // The open note with a `# title` is renamed in its title — that is
      // where its name is. Anything else gets the dialog. See
      // `linkedTitle.ts`.
      if (files.focusTitle?.(path) === true) return;
      context.setDialog({ kind: "rename", path });
      return;
    case "moveTo":
      context.setDialog({ kind: "move", path });
      return;
    case "moveUp":
    case "moveDown":
      // A folder, or a note in custom order (`orderGroup`); a browser that cannot write has no `moveFolder`.
      files.moveFolder?.(path, id === "moveUp" ? "up" : "down");
      return;
    case "sort":
      // A submenu's own id: its rows are dispatched, never it.
      return;
    case "sortCustom":
    case "sortNameAsc":
    case "sortNameDesc":
    case "sortEditedDesc":
    case "sortEditedAsc":
    case "sortCreatedDesc":
    case "sortCreatedAsc":
      if (kind === "folder") files.setFolderSort?.(path, sortOfId(id));
      return;
    case "sortInside":
      // Give every folder inside the sort this one draws by now (`undefined`: keep it, and pass it down).
      if (kind === "folder") files.setFolderSort?.(path, undefined, true);
      return;
    case "archive":
      context.setDialog({ kind: "archive", path });
      return;
    case "delete":
      files.destroy(path);
      return;
    case "share":
      context.setDialog({ kind: "share", path });
      return;
    case "duplicate":
      files.duplicate(path);
      return;
    /*
      A read, and the only item here that is offered to a console that cannot
      write. `kind` is what decides the shape of the answer — a note comes back
      as Markdown under its own name, a folder as a zip of everything in it
      this caller can see.
    */
    case "download":
      files.download(path, kind);
      return;
    case "copy":
      files.copy(path);
      return;
    case "cut":
      files.cut(path);
      return;
    case "paste":
      files.paste(folder);
      return;
    case "restore": {
      // `paths.ts` owns the archive-path arithmetic; `menu.ts` uses the same
      // function to decide whether to offer this at all, so the two cannot
      // disagree about what is restorable.
      const original = restoreTargetFor(path);
      if (original !== null) files.move(path, parentPath(original));
      return;
    }
    case "copyPath":
      context.writeClipboard(path);
      return;
    case "copyAtPath":
      // The product's addressable form. Dragging a note out of the app produces
      // the same string, so the two ways of taking a reference agree.
      context.writeClipboard(`${context.contextLabel}/${path}`);
      return;
    case "visibilityPrivate":
      files.setVisibility(path, kind, "private");
      return;
    case "visibilityTeam":
      files.setVisibility(path, kind, "team");
      return;
    case "visibilityFollow": {
      // Setting a note to its folder's default *removes* the exception rather
      // than writing a redundant line — see `setVisibility` in
      // `functions/lib/fileOps.ts`. So "use the folder's setting" is
      // expressible with the interface as it stands.
      //
      // A folder whose rule names a group has no "follow" this control can
      // express: `setVisibility` takes the two tiers, and writing `private` or
      // `team` here would change what the note reaches rather than make it
      // follow. Doing nothing is the honest answer until the group controls
      // land.
      const inherited = context.inheritedOf(path);
      if (inherited === "private" || inherited === "team") {
        files.setVisibility(path, kind, inherited);
      }
      return;
    }
    case "visibility":
      // The submenu's parent. It opens a submenu and dispatches nothing; firing
      // an id here would set a visibility nobody asked for.
      return;
  }
}
