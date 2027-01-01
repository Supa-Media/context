import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { FocusRing } from "../../../../design/components/FocusRing";
import { Icon, type IconName } from "../../../../design/components/Icon";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { layout, radii } from "../../../../design/tokens";
import { ringed } from "./cardParts";

/** How much one press of + makes the chart larger. */
const STEP = 1.2;

export function ChartTools({ zoom, fit, touch = false }: { zoom: (by: number) => void; fit: () => void; touch?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.box} testID="org-zoom">
      <Tool icon="minus" label="Zoom out" onPress={() => zoom(1 / STEP)} touch={touch} />
      <Tool icon="plus" label="Zoom in" onPress={() => zoom(STEP)} touch={touch} />
      <Tool icon="expand" label="Fit it all" onPress={fit} touch={touch} />
    </View>
  );
}

function Tool({ icon, label, onPress, touch }: { icon: IconName; label: string; onPress: () => void; touch: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      role="button"
      aria-label={label}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [ringed, styles.tool, touch && styles.touch, hovered && styles.hovered, pressed && styles.pressed]}
    >
      <Icon name={icon} size={16} />
      <FocusRing visible={focused} radius={radii.xl} inside />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { flexDirection: "row", borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.xl, backgroundColor: colors.cardSurface },
    tool: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: radii.xl },
    touch: { width: layout.minTouchTarget, height: layout.minTouchTarget },
    hovered: { backgroundColor: colors.chipFill },
    pressed: { opacity: 0.82 },
  });
