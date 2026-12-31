import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { IconName } from "../../design/components/Icon";
import { Menu } from "../../design/components/Menu";
import type { Anchor } from "../../design/components/popoverPlacement";
import type { Dialog } from "../files/actions";
import { useEditorReach } from "../files/editorReach";
import { useNoteSummary } from "../../meetings/page/noteSummary";
import type { MenuItem } from "../files/menuItem";
import { restoreTargetFor } from "../files/paths";
import type { FileEntry } from "../files/types";
import { useHomePlaces } from "../home/useHomePlaces";
import { runNoteAction } from "../layout/NoteActionsSheet";
import { cloudIdOf } from "../cloudId";
import { selectedContext, type ConsoleData } from "../types";
import { InkIcon } from "./makeMenu";

type Act = "find" | "outline" | "share" | "pin" | "moveTo" | "copyLink" | "redo" | "archive" | "restore";
type Heading = `at:${number}`;

export interface NoteMenuFacts {
  /** The editor on screen can search itself and say its headings; the app's cannot yet. */
  finds: boolean;
  outlined: boolean;
  writable: boolean;
  canShare: boolean;
  /** False for a note on a Mac: a link would open nothing. */
  linkable?: boolean;
  /** `null` where there is nowhere to pin to. */
  pinned: boolean | null;
  archived: boolean;
  /** A meeting's summary can be written again; `"pending"` while one is being written. */
  summary?: "ready" | "pending" | null;
}

const row = (id: Act, label: string, icon: IconName, more: Partial<MenuItem<Act>> = {}): MenuItem<Act> => ({ id, label, leading: <InkIcon name={icon} />, testID: `note-action-${id}`, ...more });

/** What ••• offers over an open note on the phone: only what this person can do to this note. */
export function noteMenuItems({ finds, outlined, writable, canShare, linkable = true, pinned, archived, summary = null }: NoteMenuFacts): MenuItem<Act>[] {
  const groups: MenuItem<Act>[][] = [
    [...(finds ? [row("find", "Find in note", "search")] : []), ...(outlined ? [row("outline", "Outline", "bulletList")] : []), ...(canShare ? [row("share", "Share", "share")] : [])],
    [
      ...(pinned === null ? [] : [row("pin", pinned ? "Unpin from Home" : "Pin to Home", "pin")]),
      ...(writable ? [row("moveTo", "Move to", "folder")] : []),
      ...(canShare && linkable ? [row("copyLink", "Copy link", "link")] : []),
    ],
    summary === null ? [] : [row("redo", summary === "pending" ? "Writing the summary…" : "Redo summary", "redo", { disabled: summary === "pending" })],
    !writable ? [] : archived ? [row("restore", "Restore", "undo")] : [row("archive", "Move to archive", "archive")],
  ];
  return groups.filter((group) => group.length > 0).flatMap((group, at) => (at === 0 ? group : [{ ...group[0]!, separatorBefore: true }, ...group.slice(1)]));
}

export function PhoneNoteMenu({
  data,
  entry,
  anchor,
  contextLabel,
  setBarDialog,
  onDismiss,
}: {
  data: ConsoleData;
  entry: FileEntry;
  anchor?: Anchor;
  contextLabel: string;
  setBarDialog: Dispatch<SetStateAction<Dialog>>;
  onDismiss: () => void;
}) {
  const reach = useEditorReach();
  const places = useHomePlaces(cloudIdOf(selectedContext(data)), !data.demo);
  // The note's own name heads the page already; the outline is what is under it.
  const headings = useMemo(() => (reach?.headings() ?? []).filter((heading, at) => at > 0 || heading.level > 1), [reach]);
  const summary = useNoteSummary(entry.path);
  const [outline, setOutline] = useState(false);
  // A menu says it is done after every choice; choosing Outline only turns it into the list of headings.
  const staying = useRef(false);
  const at = anchor === undefined ? {} : { anchor };
  if (outline) {
    const top = Math.min(...headings.map((heading) => heading.level));
    return (
      <Menu<Heading>
        key="outline"
        items={headings.map((heading) => ({ id: `at:${heading.at}`, label: `${"\u2003".repeat(heading.level - top)}${heading.text}`, ...(heading.level === top ? { leading: <InkIcon name="heading" /> } : {}) }))}
        {...at}
        onSelect={(id) => reach?.goTo(Number(id.slice(3)))}
        onDismiss={onDismiss}
      />
    );
  }
  const items = noteMenuItems({
    finds: reach !== null,
    outlined: headings.length > 0,
    writable: data.files.canEdit && !entry.readOnly,
    canShare: data.files.canShare && !entry.readOnly,
    linkable: data.files.macSharing === undefined,
    pinned: places.togglePin === null ? null : places.pins.some((pin) => pin.path === entry.path),
    archived: restoreTargetFor(entry.path) !== null,
    summary: summary === null ? null : summary.pending ? "pending" : "ready",
  });
  return (
    <Menu<Act>
      key="acts"
      items={items}
      {...at}
      onSelect={(id) => {
        if (id === "outline") {
          staying.current = true;
          return setOutline(true);
        }
        if (id === "find") return reach?.find();
        if (id === "redo") return summary?.redo();
        if (id === "pin") return places.togglePin?.(entry.path, "note");
        runNoteAction(id, { data, entry, contextLabel, setBarDialog });
      }}
      onDismiss={() => {
        if (staying.current) staying.current = false;
        else onDismiss();
      }}
    />
  );
}
