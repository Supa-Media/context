import { StyleSheet, View } from "react-native";
import { EmptyState } from "../../../design/components/EmptyState";

/**
 * Nothing open: a note's drawing and three words in the middle of the pane, and
 * nothing else (guide section 7; Sayo, 2026-12-14, removed the line under it).
 */
export function Empty() {
  return (
    <View style={styles.middle} testID="browse-empty">
      <EmptyState icon="file" headline="Choose a note" />
    </View>
  );
}

const styles = StyleSheet.create({
  middle: { flexGrow: 1, justifyContent: "center" },
});
