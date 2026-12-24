import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon, type IconName } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors, type Shadows } from "../../design/theme";

/** A round key that floats over the page's top corner. */
export function PhoneKey({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.float, styles.key, pressed && styles.pressed]} testID={testID}>
      <Icon name={icon} size={20} />
    </Pressable>
  );
}

/** Several keys in one floating capsule. */
export function PhoneCapsule({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return <View style={[styles.float, styles.capsule]}>{children}</View>;
}

export function CapsuleKey({ icon, label, count = 0, onPress, testID }: { icon: IconName; label: string; count?: number; onPress: () => void; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count === 0 ? label : `${label}, ${count} ${count === 1 ? "comment" : "comments"}`}
      style={({ pressed }) => [styles.inCapsule, pressed && styles.pressed]}
      testID={testID}
    >
      <Icon name={icon} size={20} />
      {count === 0 ? null : <Text style={styles.count}>{count}</Text>}
    </Pressable>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    float: { height: layout.minTouchTarget, borderRadius: radii.pill, backgroundColor: colors.menuSurface, boxShadow: shadows.floating },
    key: { width: layout.minTouchTarget, alignItems: "center", justifyContent: "center" },
    capsule: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.x1 },
    inCapsule: { width: layout.minTouchTarget, height: layout.minTouchTarget, alignItems: "center", justifyContent: "center" },
    pressed: { opacity: 0.6 },
    count: { position: "absolute", top: space.x1, right: space.x1, fontFamily: fonts.body, fontSize: touchType.meta, lineHeight: 14, fontWeight: "600", color: colors.accent },
  });
