import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Glass } from "../../design/components/Glass";
import { Icon, type IconName } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useColors, useTheme, useThemedStyles, type Colors } from "../../design/theme";

/** A round key that floats over the page's top corner: glass, a hairline, and its drawing in ink. */
export function PhoneKey({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.key, pressed && styles.keyPressed]} testID={testID}>
      <KeyGlass />
      <Icon name={icon} size={20} color={useColors().text} />
    </Pressable>
  );
}

/** Several keys in one floating capsule. */
export function PhoneCapsule({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.capsule}>
      <KeyGlass />
      {children}
    </View>
  );
}

export function CapsuleKey({ icon, label, count = 0, after = false, expanded, onPress, testID }: { icon: IconName; label: string; count?: number; /** Another key stands before it, and a line between the two. */ after?: boolean; /** It opens a menu: whether that is open. */ expanded?: boolean; onPress: () => void; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count === 0 ? label : `${label}, ${count} ${count === 1 ? "comment" : "comments"}`}
      aria-expanded={expanded}
      {...(expanded === undefined ? {} : ({ "aria-haspopup": "menu" } as object))}
      style={({ pressed }) => [styles.inCapsule, pressed && styles.pressed]}
      testID={testID}
    >
      {after ? <View aria-hidden style={styles.between} /> : null}
      <Icon name={icon} size={20} color={useColors().text} />
      {count === 0 ? null : <Text style={styles.count}>{count}</Text>}
    </Pressable>
  );
}

function KeyGlass() {
  return <Glass radius={layout.minTouchTarget / 2} shadow={useTheme().shadows.glassKey} />;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    key: { width: layout.minTouchTarget, height: layout.minTouchTarget, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
    keyPressed: { transform: [{ scale: 0.94 }] },
    capsule: { flexDirection: "row", alignItems: "center", height: layout.minTouchTarget, paddingHorizontal: 2, borderRadius: radii.pill },
    inCapsule: { width: layout.minTouchTarget, height: layout.minTouchTarget, alignItems: "center", justifyContent: "center" },
    between: { position: "absolute", left: 0, top: space.x3, bottom: space.x3, width: StyleSheet.hairlineWidth, backgroundColor: colors.lineStrong },
    pressed: { opacity: 0.6 },
    count: { position: "absolute", top: space.x1, right: 3, fontFamily: fonts.body, fontSize: touchType.meta, lineHeight: 14, fontWeight: "600", color: colors.muted },
  });
