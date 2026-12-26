import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { StyleSheet, View } from "react-native";
import { FrameIconButton } from "../../../app/AppFrame";
import { Button } from "../../../design/components/Button";
import { useMenuAnchor } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { StatusWords, statusToneOf } from "../../../design/components/StatusWords";
import { STEPS_BACK, useTypingDim } from "../../../design/typingDim";
import { layout, space } from "../../../design/tokens";
import { Breadcrumb } from "../../files/Breadcrumb";
import type { Dialog } from "../../files/actions";
import type { FileBrowser } from "../../files/browser";
import type { FileEntry } from "../../files/types";
import { TrashedLine, RestoreButton, type TrashedView } from "../../files/noteEditor/trashed";
import { PresencePile, useTexWritingIn } from "../../presence/PresencePile";
import type { Presence } from "../../presence/usePresence";
import { NoteActionsSheet } from "../../layout/NoteActionsSheet";
import { useConsoleNav } from "../../ConsoleNavContext";
import type { ConsoleData } from "../../types";
import type { NoteSay } from "../../layout/noteSays";

/**
 * The bar over an open note on a pointer layout (Quiet, approved by the owner on 2026-12-22): where the note is, at
 * the left; who is here, Share and •••, at the right. Everything else a note can do is a row behind •••, the same
 * menu the phone opens (`noteActions.ts`), so the page itself is what the eye lands on.
 *
 * Between the two sits at most one line of plain words, and only when there is something to know: the note is out of
 * reach of the server, Tex is writing in it, or this person may only read it. Nothing is said when all is well.
 *
 * `‹ ›` lead the path: they walk between notes, so they are the note's (owner, 2026-09-28).
 */
export function NoteBar({
  data,
  files,
  entry,
  contextLabel,
  presence,
  you,
  say,
  trashed,
  onShare,
  openCrumbMenu,
  setDialog,
  extra,
}: {
  data: ConsoleData;
  files: FileBrowser;
  entry: FileEntry;
  contextLabel: string;
  /** The open note's room; absent while the editor does not hold this note. */
  presence?: Presence;
  you: string | null;
  /** The one line of words, or null when there is nothing to know (`noteSays.ts`). */
  say: NoteSay | null;
  trashed?: TrashedView;
  /** Absent for somebody who may not share this note. */
  onShare?: (path: string) => void;
  openCrumbMenu: (folder: string, anchor: { x: number; y: number }) => boolean;
  /** Where a menu row's dialog is raised: this pane's own. */
  setDialog: Dispatch<SetStateAction<Dialog>>;
  /** A note's own rare control: a meeting's Redo summary, a cast's preview. */
  extra?: ReactNode;
}) {
  const nav = useConsoleNav();
  const more = useMenuAnchor();
  useTypingDim();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<Anchor | undefined>(undefined);
  const texWriting = useTexWritingIn(presence);
  const words: NoteSay | null = texWriting ? { text: "Tex is writing", tone: "quiet" } : say;
  return (
    <View style={styles.bar} testID="note-bar" {...STEPS_BACK}>
      <View style={styles.path}>
        <Breadcrumb 
          path={entry.path}
          quiet
          history={nav === null ? undefined : { canBack: nav.canBack, canForward: nav.canForward, onBack: nav.back, onForward: nav.forward }}
          onSelectFolder={files.select}
          onFolderMenu={openCrumbMenu}
        />
      </View>
      {trashed !== undefined ? (
        <TrashedLine trashed={trashed} style={styles.trashed} />
      ) : words !== null ? (
        <View style={styles.say} role="status" testID="note-says">
          <StatusWords tone={words.tone === "quiet" ? "quiet" : statusToneOf(words.tone)} numberOfLines={1}>
            {words.text}
          </StatusWords>
          {words.detail === undefined ? null : (
            <StatusWords tone="quiet" numberOfLines={1} style={styles.detail}>
              {words.detail}
            </StatusWords>
          )}
        </View>
      ) : null}
      {extra}
      {presence === undefined ? null : <PresencePile presence={presence} compact={false} you={you} />}
      {data.visitor?.oneNote === true && data.visitor.signIn !== undefined ? (
        <Button kind="quiet" size="sm" label="Sign in" onPress={data.visitor.signIn} style={styles.share} testID="note-sign-in" />
      ) : null}
      {trashed !== undefined ? (
        <RestoreButton trashed={trashed} />
      ) : onShare === undefined || entry.readOnly ? null : (
        <Button kind="quiet" size="sm" label="Share" onPress={() => onShare(entry.path)} style={styles.share} testID="browse-share" />
      )}
      {/* On a public link the menu held only Copy link, which Share already does, and a switch between two views that look the same. */}
      {trashed !== undefined || data.visitor?.oneNote === true ? null : (
        <View ref={more.ref} collapsable={false}>
          <FrameIconButton
            icon="more"
            label="Note actions"
            onPress={() => {
              more.measure(setAt);
              setOpen(true);
            }}
            testID="note-actions"
          />
        </View>
      )}
      {open ? (
        <NoteActionsSheet
          data={data}
          entry={entry}
          {...(at === undefined ? {} : { anchor: at })}
          contextLabel={contextLabel}
          setBarDialog={setDialog}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.x2,
    height: layout.noteBarHeight,
    paddingLeft: 24,
    paddingRight: space.x4,
  },
  // The path yields first: a long one ends in an ellipsis, and the controls keep their places.
  path: { flex: 1, minWidth: 0 },
  share: { alignSelf: "center" },
  trashed: { flexShrink: 0, marginRight: space.x1 },
  say: { flexDirection: "row", alignItems: "center", gap: 6, marginRight: space.x1, flexShrink: 1, minWidth: 0 },
  detail: { flexShrink: 1, minWidth: 0 },
});
