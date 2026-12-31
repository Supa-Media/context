import { copyTargetFor } from "../files/shareDialog/copyTarget";
import type { Dispatch, SetStateAction } from "react";
import { Menu } from "../../design/components/Menu";
import type { Anchor } from "../../design/components/popoverPlacement";
import { writeClipboard } from "../../design/clipboard";
import { useCopyNoteText } from "../files/useCopyNoteText";
import { runMenuAction, type ActionContext, type Dialog } from "../files/actions";
import { displayName, parentPath } from "../files/paths";
import { setReadMode, useReadMode } from "../files/readMode";
import { findEntry, treeRowFor } from "../files/tree";
import type { FileEntry } from "../files/types";
import { cloudIdOf } from "../cloudId";
import { selectedContext, type ConsoleData } from "../types";
import { useNoteSubscription } from "../files/comments/useNoteSubscription";
import { noteActionItems, type NoteActionId } from "./noteActions";
import { askAddProperty } from "../files/noteEditor/chips/addPropertyAsk";
import { trackButton } from "../../observability/client";
import { isPagePath } from "@context/shared/src/pages/index.cjs";
import { PAGE_VIEW_AVAILABLE } from "../files/pageView/PageView";
import { setPageAsText, usePageAsText } from "../files/pageView/pageText";

/**
 * The ••• menu over the open note — see `noteActions.ts` for which rows and
 * why. This draws them with the shared `Menu`, opened from the ••• button on
 * every width (no bottom sheet), and runs each one through the operation the
 * tree's menu already runs.
 */
export function NoteActionsSheet({
  data,
  entry,
  anchor,
  contextLabel,
  setBarDialog,
  onNewNote,
  onSearch,
  onDismiss,
}: {
  data: ConsoleData;
  entry: FileEntry;
  /** The phone's New note row; absent where the row is not drawn. */
  onNewNote?: () => void;
  /** The phone's Search row, under New note; absent where the row is not drawn. */
  onSearch?: () => void;
  /** The ••• button's rect: the menu opens from it (UI guide 3-components, Menu). */
  anchor?: Anchor;
  contextLabel: string;
  /** The console's `barDialog` setter — a visitor's Share is a copy there. */
  setBarDialog: Dispatch<SetStateAction<Dialog>>;
  onDismiss: () => void;
}) {
  const files = data.files;
  const visitor = data.visitor;
  const reading = useReadMode();
  const asText = usePageAsText(entry.path);
  const page = PAGE_VIEW_AVAILABLE && isPagePath(entry.path);
  // The wide head's Subscribe bell, as a row: null, and no row, until the comments door says where the reader stands.
  const subscription = useNoteSubscription(visitor !== undefined ? null : cloudIdOf(selectedContext(data)), selectedContext(data)?.slug, entry.kind === "file" ? entry.path : null, files.say);
  const items = noteActionItems({
    entry,
    canEdit: files.canEdit,
    canShare: files.canShare,
    linkable: files.macSharing === undefined,
    visitor: visitor !== undefined,
    reading,
    pageAsText: page ? asText : undefined,
    subscribed: subscription?.on,
    // A page's bar on a phone is its cover's, with ••• alone on it.
    shareInBar: !(page && onNewNote !== undefined),
    newNote: onNewNote !== undefined,
    search: onSearch !== undefined,
  });

  const copyNoteText = useCopyNoteText(data);
  const copyText = () => void copyNoteText(entry.path);

  const run = (id: NoteActionId) => {
    onDismiss();
    if (id === "newNote") return onNewNote?.();
    if (id === "search") return onSearch?.();
    if (id === "read") return setReadMode(!reading);
    if (id === "pageText") return setPageAsText(entry.path, !asText);
    if (id === "addProperty") return askAddProperty();
    if (id === "copyText") return copyText();
    if (id === "subscribe") return subscription?.toggle();
    runNoteAction(id, { data, entry, contextLabel, setBarDialog });
  };

  return (
    <Menu<NoteActionId>
      items={items}
      {...(anchor === undefined ? {} : { anchor })}
      title={displayName(entry.name)}
      onSelect={run}
      onDismiss={onDismiss}
    />
  );
}

/**
 * One of a note's actions, for the note in front of you: the ••• menu's rows
 * and the phone's Share button both run them here, so the two cannot disagree
 * about what Share does.
 */
export function runNoteAction(
  /** New note, Search, reading mode, Add property, Copy text and Subscribe are the sheet's own rows (`NoteActionsSheet`), not operations on the note. */
  id: Exclude<NoteActionId, "newNote" | "search" | "read" | "pageText" | "addProperty" | "copyText" | "subscribe">,
  {
    data,
    entry,
    contextLabel,
    setBarDialog,
  }: {
    data: ConsoleData;
    entry: FileEntry;
    contextLabel: string;
    setBarDialog: Dispatch<SetStateAction<Dialog>>;
  },
): void {
  const files = data.files;
  const visitor = data.visitor;
  if (id === "copyLink") {
    trackButton("copy_link");
    if (visitor !== undefined) return visitor.share(entry.path);
    /*
      The share sheet's own Copy link: the note's public link when it has one,
      the workspace link otherwise (`copyTargetFor`). `copyShareLink`
      mints-or-reuses it inside the press, which is what lets iOS Safari's
      clipboard accept the write.
    */
    void files
      .copyShareLink(copyTargetFor(entry.path, files.openLinkPaths))
      .then(({ message }) => {
        if (message !== null) files.say(message);
      });
    return;
  }
  const folderDefault = files.listings[parentPath(entry.path)]?.folderDefault ?? "private";
  const context: ActionContext = {
    files,
    contextLabel,
    select: files.select,
    setDialog: setBarDialog,
    writeClipboard: (text) => void writeClipboard(text),
    inheritedOf: (path) => findEntry(files.listings, path)?.inherited ?? "private",
  };
  runMenuAction(id, { kind: "row", row: treeRowFor(entry, folderDefault) }, context);
}
