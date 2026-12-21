/**
 * A helper's thread, under its header: its Progress list as one quiet line, "Progress 3 of 5", that opens the steps
 * (the helper threads artboard Dev approved, 2026-12-21). Read from the helper's own note, which it keeps current.
 * Drawn only when the note has steps.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../design/components/Icon";
import { Text } from "../design/components/Text";
import { space } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { progressWords, type HelperStep } from "../console/files/folderPage/areas/botHelpers";

export function HelperProgress({ steps }: { steps: readonly HelperStep[] }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const words = progressWords(steps);
  if (words === null) return null;
  return (
    <View style={styles.root} testID="helper-progress">
      <Pressable onPress={() => setOpen((was) => !was)} accessibilityRole="button" aria-expanded={open} style={styles.line} testID="helper-progress-toggle">
        <Text variant="meta" style={styles.muted}>
          {words}
        </Text>
        <View style={styles.show}>
          <Text variant="meta" style={styles.muted}>
            {open ? "Hide" : "Show"}
          </Text>
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} color={colors.muted} />
        </View>
      </Pressable>
      {open
        ? steps.map((step, index) => (
            <View key={index} style={styles.step} accessibilityLabel={`${step.done ? "Done" : "To do"}: ${step.text}`}>
              {step.done ? <Icon name="check" size={12} color={colors.muted} /> : <View style={styles.mark} />}
              <Text variant="meta" style={[styles.stepText, step.done && styles.done]}>
                {step.text}
              </Text>
            </View>
          ))
        : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { borderBottomWidth: 1, borderBottomColor: colors.line, paddingHorizontal: space.x4, paddingBottom: space.x2 },
    line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 36 },
    show: { flexDirection: "row", alignItems: "center", gap: 4 },
    muted: { color: colors.muted },
    step: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingVertical: 3 },
    stepText: { color: colors.text, flexShrink: 1 },
    done: { color: colors.muted, textDecorationLine: "line-through" },
    mark: { width: 12 },
  });
