import { StyleSheet, View } from "react-native";
import { SwipeChoice } from "../../../design/components/sketch/SwipeChoice";
import { space } from "../../../design/tokens";
import { useAppearance } from "../../../design/theme";
import { setAppearance, type Appearance } from "../../../design/appearance";

const OPTIONS: readonly { key: Appearance; label: string }[] = [
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
  { key: "system", label: "Device" },
];

/**
 * Light, Dark, or whatever the device says — the Look row on the settings home
 * (Dev2, 2026-10-14). Three plain words with the pick swiped with the highlighter, the
 * shared `SwipeChoice` (R9: "plain words, the pick swiped with the highlighter"), in place
 * of the segmented capsule. The pick applies at once and is saved on the
 * account (`design/appearance.ts`).
 */
export function AppearancePicker() {
  const value = useAppearance();
  return (
    <View style={styles.row} role="radiogroup" aria-label="Look" testID="appearance-picker">
      {OPTIONS.map((option) => (
        <SwipeChoice
          key={option.key}
          label={option.label}
          on={option.key === value}
          onPress={() => void setAppearance(option.key)}
          testID={`appearance-${option.key}`}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, justifyContent: "flex-end" },
});
