import type { Dispatch, RefObject, SetStateAction } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { FrameIconButton } from "../../app/AppFrame";
import { StatusWords, statusToneOf } from "../../design/components/StatusWords";
import { layout, pointerType, space } from "../../design/tokens";
import type { Dialog } from "../files/actions";
import { saveChip } from "../files/status";
import type { FileEntry } from "../files/types";
import { trashedViewOf } from "../files/noteEditor/trashed";
import { PresencePile, useTexWritingIn } from "../presence/PresencePile";
import { useNoteBarPresence } from "../presence/noteBarPresence";
import { presenceShown } from "../presence/pile";
import type { ConsoleData } from "../types";
import { runNoteAction } from "./NoteActionsSheet";
import { noteSays } from "./noteSays";

/*
  The trailing side of the phone's bar over a note (Quiet, approved by the owner on 2026-12-22): a word when there is
  something to know, who else is here, Share and •••. Its other side is ‹ and the folder (`PhoneBack`). Two pieces,
  because the frame lays the word out as the part of the row that gives way (`syncSlot`) and the rest as the part that
  keeps its size.
*/

/** The word: "Offline", "View only". Pressing one about the connection opens the sheet that explains it. */
export function PhoneNoteSay({ data, entry, onOpenSync }: { data: ConsoleData; entry: FileEntry; onOpenSync: () => void }) {
  const files = data.files;
  const say = noteSays({
    sync: files.sync,
    save: files.editor.path === entry.path ? saveChip({ editor: files.editor, now: Date.now(), trashed: files.trashed != null }) : null,
    canEdit: files.canEdit,
    readOnly: entry.readOnly === true,
    owner: null,
    wide: false,
  });
  if (say === null) return null;
  const words = (
    <StatusWords tone={say.tone === "quiet" ? "quiet" : statusToneOf(say.tone)} numberOfLines={1} textStyle={styles.words}>
      {say.text}
    </StatusWords>
  );
  if (say.label === undefined) return <View style={styles.say} testID="note-says">{words}</View>;
  return (
    <Pressable
      onPress={onOpenSync}
      accessibilityRole="button"
      accessibilityLabel={`${say.label}. Show sync details`}
      style={({ pressed }) => [styles.say, pressed ? styles.pressed : null]}
      testID="sync-pill"
    >
      {words}
    </Pressable>
  );
}

/** Who else is here, Share, and •••. */
export function PhoneNoteTrailing({
  data,
  entry,
  contextLabel,
  setBarDialog,
  onOpenActions,
  actionsRef,
}: {
  data: ConsoleData;
  entry: FileEntry;
  contextLabel: string;
  setBarDialog: Dispatch<SetStateAction<Dialog>>;
  onOpenActions: (() => void) | undefined;
  actionsRef?: RefObject<View | null>;
}) {
  const presence = useNoteBarPresence();
  const texWriting = useTexWritingIn(presence ?? undefined);
  const visitor = data.visitor !== undefined;
  // A visitor's Share is a copied link; a note in the trash is put back, not shared.
  const shares = trashedViewOf(data.files) === undefined && !entry.readOnly && (visitor || data.files.canShare);
  return (
    <>
      {/* The reader's own face is not drawn here: a phone's bar has room for a fact, and that they are here is not one. */}
      {presence !== null && (texWriting || presenceShown(presence)) ? <PresencePile presence={presence} compact /> : null}
      {texWriting ? (
        <StatusWords tone="quiet" numberOfLines={1} textStyle={styles.words} style={styles.writing} testID="note-says">
          Tex is writing
        </StatusWords>
      ) : null}
      {shares ? (
        <FrameIconButton
          label="Share"
          icon="share"
          grouped
          onPress={() => runNoteAction(visitor ? "copyLink" : "share", { data, entry, contextLabel, setBarDialog })}
          testID="note-share"
        />
      ) : null}
      {onOpenActions === undefined ? null : (
        <View ref={actionsRef} collapsable={false}>
          <FrameIconButton label="Note actions" icon="more" grouped onPress={onOpenActions} testID="note-actions" />
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  say: { minHeight: layout.minTouchTarget, justifyContent: "center", paddingHorizontal: space.x2, flexShrink: 1, minWidth: 0 },
  words: { fontSize: pointerType.ui, lineHeight: 20 },
  writing: { alignSelf: "center", marginRight: space.x1 },
  pressed: { opacity: 0.7 },
});
