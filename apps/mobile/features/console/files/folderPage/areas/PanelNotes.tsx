/** The area's own notes in its side panel (`AreaPanel.tsx`). */

import { Pressable, StyleSheet, View } from "react-native";
import { Icon, type IconName } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { displayName } from "../../paths";
import type { ItemEntry } from "../model";
import { fileKind } from "./seat";

const KIND_ICON: Record<ReturnType<typeof fileKind>, IconName> = { folder: "folder", note: "file", page: "file", sheet: "grid", file: "file" };
const KIND_WORD: Record<ReturnType<typeof fileKind>, string> = { folder: "folder", page: "Page", sheet: "CSV", note: "", file: "" };

/** The area's own notes, pages, sheets and folders; one press opens one. */
export function PanelNotes({ files, onOpen }: { files: readonly ItemEntry[]; onOpen: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View>
      {files.map((entry) => {
        const kind = fileKind(entry);
        const name = displayName(entry.name).replace(/\.page$/, "");
        return (
          <Pressable
            key={entry.path}
            onPress={() => onOpen(entry.path)}
            role="link"
            accessibilityLabel={name}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.note, hovered && styles.hover]}
            testID={`area-panel-note-${entry.path}`}
          >
            <Icon name={KIND_ICON[kind]} size={14} />
            <Text variant="tree" style={styles.noteName} numberOfLines={1}>{name}</Text>
            {KIND_WORD[kind] === "" ? null : <Text variant="treeMeta" style={styles.muted}>{KIND_WORD[kind]}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    muted: { color: colors.muted },
    hover: { backgroundColor: colors.chipFill },
    note: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 30, paddingHorizontal: space.x1, marginHorizontal: -space.x1, borderRadius: radii.sm },
    noteName: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  });
