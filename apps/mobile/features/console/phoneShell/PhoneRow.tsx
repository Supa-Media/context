import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { fonts, layout, leading, space, touchType, tracking } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";

/** The name over one of the phone's lists: Notes, Mail, You. One size and one place for all. */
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
  endMark,
  said,
  busy = false,
  label,
  picked,
  onPress,
  onIntent,
  onLongPress,
  delayLongPress,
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
  /** A quiet drawing before that word. */
  endMark?: ReactNode;
  /** What that drawing says, for a screen reader. */
  said?: string;
  /** Pressed and still opening. */
  busy?: boolean;
  label?: string;
  /** Being picked, with others: whether this one is. */
  picked?: boolean;
  onPress: () => void;
  /** A finger is on it: it is probably next. */
  onIntent?: () => void;
  onLongPress?: () => void;
  delayLongPress?: number;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={onIntent}
      onLongPress={onLongPress}
      delayLongPress={delayLongPress}
      {...(onLongPress === undefined ? {} : { accessibilityActions: [{ name: "more", label: "More" }], onAccessibilityAction: onLongPress })}
      accessibilityRole={picked === undefined ? "button" : "checkbox"}
      aria-checked={picked}
      accessibilityLabel={label ?? [title, aside, waits ? `Waiting on you: ${sub}` : sub, typeof end === "string" ? end : "", said].filter(Boolean).join(", ")}
      style={({ pressed }) => [styles.row, (pressed || busy) && styles.pressed]}
      testID={testID}
    >
      {mark}
      <View style={styles.words}>
        <Text style={[styles.title, strong && styles.strong]} numberOfLines={1}>
          {title}
          {aside ? <Text style={styles.aside}>{`  ${aside}`}</Text> : null}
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
      {endMark}
      {typeof end === "string" ? <Text style={styles.end}>{end}</Text> : end}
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
      letterSpacing: tracking(layout.phonePageTitle, -0.015),
      color: colors.text,
      paddingHorizontal: space.x4,
      paddingTop: space.x1,
      paddingBottom: 14,
    },
    section: { fontFamily: fonts.body, fontSize: layout.phoneRowMeta, lineHeight: 20, letterSpacing: 0.1, fontWeight: "500", color: colors.muted, paddingHorizontal: space.x4, paddingTop: 22, paddingBottom: 6 },
    row: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: layout.phoneRow, paddingHorizontal: space.x4, paddingVertical: space.x1 },
    pressed: { backgroundColor: colors.chipFill },
    words: { flex: 1, minWidth: 0 },
    title: { fontFamily: fonts.body, fontSize: touchType.body, lineHeight: 24, letterSpacing: -0.1, color: colors.text },
    strong: { fontWeight: "600" },
    wait: { fontSize: layout.phoneRowSub, lineHeight: 20, fontWeight: "600", color: colors.warn },
    sub: { fontFamily: fonts.body, fontSize: layout.phoneRowSub, lineHeight: 20, color: colors.muted },
    aside: { fontFamily: fonts.body, fontSize: layout.phoneRowSub, fontWeight: "400", letterSpacing: 0, color: colors.muted },
    end: { fontFamily: fonts.body, fontSize: layout.phoneRowMeta, lineHeight: 18, fontVariant: ["tabular-nums"], color: colors.muted },
  });
