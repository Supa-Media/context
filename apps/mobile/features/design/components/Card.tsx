import type { ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { radii } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";

/**
 * A card: a group of facts on a page, never the page itself (UI guide,
 * 3-components "A group of facts"; Sayo's approved mock, Dec 9, 2026).
 *
 * The mock's `.card`: a hairline edge in `lineStrong`, corner 10 on every
 * width, the page's own paper (`surface`) inside, padding 12 × 14, and no
 * shadow. It is not a tinted box: the edge says where the group starts and
 * ends, the paper stays the page's. Settings pages and whole screens are not
 * cards (R10): they are flat rows on the page.
 */
export function Card({
  children,
  style,
  testID,
}: {
  children: ReactNode;
  style?: ViewStyle;
  /**
   * So a test can find the card itself rather than something inside it.
   *
   * A rule of the form "these two statements are never on screen together"
   * cannot be checked by reading text — both are ordinary copy — so the
   * container has to be findable, the same reason `Notice` takes one.
   */
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.card, style]} testID={testID}>
      {children}
    </View>
  );
}

/** `.row` — the horizontal group used inside cards. */
export function Row({
  children,
  style,
  divided = false,
  testID,
}: {
  children: ReactNode;
  style?: ViewStyle;
  /** `border-top:1px solid var(--line)` plus the 10px vertical padding. */
  divided?: boolean;
  /** For a row that is a thing in itself — a toolbar — rather than a layout. */
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.row, divided && styles.divided, style]} testID={testID}>
      {children}
    </View>
  );
}

/** `.row .grow` — the flexible middle of a row, allowed to truncate. */
export function Grow({
  children,
  style,
  testID,
}: {
  children: ReactNode;
  style?: ViewStyle;
  /** Same as `Card`'s, and for the same reason: a test needs a handle on the
   * block rather than on a string inside it. */
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.grow, style]} testID={testID}>
      {children}
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
  },
  divided: {
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  grow: {
    flex: 1,
    minWidth: 0,
  },
});
