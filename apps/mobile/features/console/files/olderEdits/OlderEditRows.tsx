/** File waiting edits by account. */
import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { radii } from "../../../design/tokens";
import type { OlderEditsView } from "./useOlderEditsState";
import { CANT_OPEN, COULDNT_CHECK, TRY_AGAIN, folderOf, isFolder, titleOf } from "./words";

export function OlderEditRows({ older, onOpened }: { older: OlderEditsView; onOpened: () => void }) {
  return (
    <>
      {older.unchecked ? (
        <PressRow
          accessibilityLabel={`${COULDNT_CHECK}. ${TRY_AGAIN}`}
          onPress={older.retry}
          radius={radii.md}
          style={styles.row}
          testID="older-edit-retry"
        >
          <View style={styles.words}>
            <Text variant="rowTitle" numberOfLines={1}>
              {COULDNT_CHECK}
            </Text>
            <Text variant="rowSub" numberOfLines={1}>
              {TRY_AGAIN}
            </Text>
          </View>
        </PressRow>
      ) : null}
      {older.rows.map((look) => (
        <PressRow
          key={look.edit.id}
          accessibilityLabel={`Check ${titleOf(look)}`}
          onPress={() => {
            older.openEdit(look.edit.id);
            onOpened();
          }}
          radius={radii.md}
          style={styles.row}
          testID={`older-row-${look.edit.id}`}
        >
          <Icon name={isFolder(look) ? "folder" : "file"} size={16} />
          <View style={styles.words}>
            <Text variant="rowTitle" numberOfLines={1}>
              {titleOf(look)}
            </Text>
            <Text variant="rowSub" numberOfLines={1}>
              {folderOf(look)}
            </Text>
          </View>
        </PressRow>
      ))}
    </>
  );
}

export function OlderEditLost() {
  return (
    <Text variant="meta" role="status" aria-live="polite" style={styles.lost} testID="older-edit-lost">
      {CANT_OPEN}
    </Text>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingVertical: 6, paddingHorizontal: 10, borderRadius: radii.md },
  words: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  lost: { paddingHorizontal: 4 },
});
