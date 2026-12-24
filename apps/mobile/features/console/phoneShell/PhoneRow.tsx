import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { fonts, layout, leading, space, touchType, tracking } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";

/** The name over one of the phone's three lists: Notes, Mail, You. One size and one place for all three. */
export function PhoneTitle({ children }: { children: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text style={styles.pageTitle} accessibilityRole="header">
      {children}
    </Text>
  );
}

/** A list's heading on the phone: "Pinned", "Today", "Workspaces". */
export function PhoneSection({ children }: { children: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text style={styles.section} accessibilityRole="header">
      {children}
    </Text>
  );
}

/** One row of the phone's lists: a mark, a name with an optional line under it, and a word at the end. */
export function PhoneRow({
  mark,
  title,
  aside,
  sub,
  waits = false,
  strong = false,
  end,
  busy = false,
  inset = false,
  label,
  onPress,
  onIntent,
  testID,
}: {
  mark: ReactNode;
  title: string;
  /** A few quieter words after the name: whose seat it is. */
  aside?: string;
  sub?: string;
  /** The line under the name is something waiting on the reader. */
  waits?: boolean;
  /** Unread. */
  strong?: boolean;
  end?: ReactNode;
  /** Pressed and still opening. */
  busy?: boolean;
  /** Inside a card, whose own margin it stands in. */
  inset?: boolean;
  label?: string;
  onPress: () => void;
  /** A finger is on it: it is probably next. */
  onIntent?: () => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={onIntent}
      accessibilityRole="button"
      accessibilityLabel={label ?? [title, aside, waits ? `Waiting on you: ${sub}` : sub, typeof end === "string" ? end : ""].filter(Boolean).join(", ")}
      style={({ pressed }) => [styles.row, inset && styles.inset, (pressed || busy) && styles.pressed]}
      testID={testID}
    >
      {mark}
      <View style={styles.words}>
        <Text style={[styles.title, strong && styles.strong]} numberOfLines={1}>
          {title}
          {aside ? <Text style={styles.sub}>{`  ${aside}`}</Text> : null}
        </Text>
        {sub === undefined || sub === "" ? null : waits ? (
          <StatusWords tone="waiting" numberOfLines={1} textStyle={styles.wait}>
            {sub}
          </StatusWords>
        ) : (
          <Text style={styles.sub} numberOfLines={1}>
            {sub}
          </Text>
        )}
      </View>
      {typeof end === "string" ? <Text style={styles.sub}>{end}</Text> : end}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pageTitle: {
      fontFamily: fonts.reading,
      fontSize: layout.phonePageTitle,
      lineHeight: leading(layout.phonePageTitle, 1.15),
      fontWeight: "600",
      letterSpacing: tracking(layout.phonePageTitle, -0.01),
      color: colors.text,
      paddingHorizontal: space.x6,
      paddingTop: space.x1,
      paddingBottom: space.x3,
    },
    section: { fontFamily: fonts.body, fontSize: touchType.meta, lineHeight: 18, fontWeight: "600", color: colors.muted, paddingHorizontal: space.x6, paddingTop: space.x5, paddingBottom: space.x2 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: layout.phoneRow, paddingHorizontal: space.x6, paddingVertical: space.x1 },
    inset: { paddingHorizontal: space.x4 },
    pressed: { backgroundColor: colors.chipFill },
    words: { flex: 1, minWidth: 0 },
    title: { fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 22, color: colors.text },
    strong: { fontWeight: "600" },
    wait: { fontSize: touchType.meta, lineHeight: 18, color: colors.warn },
    sub: { fontFamily: fonts.body, fontSize: touchType.meta, lineHeight: 18, color: colors.muted },
  });
