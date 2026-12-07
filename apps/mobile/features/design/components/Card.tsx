import type { ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions, type ViewStyle } from "react-native";
import { densityFor } from "../../app/frame";
import { radii } from "../tokens";
import { cardShadow, direction } from "../tokens/direction";
import { useThemedStyles, type Colors } from "../theme";

/**
 * `.card` — surface-2, hairline border, 12px radius, 17/18 padding.
 *
 * The compact card takes `radii.sheet`, the outer 16 of the one nesting family
 * (Dec 4, 2026, Radius A) that desktop and phone now share. The default card
 * takes `radii.card`, the container 10. A compact card is the widest thing on
 * its screen, so it takes the outer corner.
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
  const compact = densityFor(useWindowDimensions().width) === "compact";
  return (
    <View style={[styles.card, compact && styles.cardCompact, style]} testID={testID}>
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
    borderColor: direction.cards === "shadow" ? "transparent" : colors.line,
    borderRadius: radii.card,
    backgroundColor: colors.surface2,
    ...(direction.cards === "shadow" ? { boxShadow: cardShadow(isLight(colors.text) ? "dark" : "light") } : null),
    paddingVertical: 17,
    paddingHorizontal: 18,
  },
  cardCompact: { borderRadius: radii.sheet },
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

/** Whether a colour is a light one: a light ink means a dark world. */
function isLight(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return ((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255) > 384;
}
