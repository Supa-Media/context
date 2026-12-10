import { StyleSheet, View, type ViewStyle } from "react-native";
import { useColors, type Colors } from "../theme";

export type DotTone = "ok" | "warn" | "crit" | "neutral" | "accent";

/**
 * Tone → token, as a function of the palette.
 *
 * A frozen `Record` here would hold the colours of whichever world was
 * imported first and keep handing them out after the appearance changed —
 * the same trap as a module-scope `StyleSheet.create`, in four lines instead
 * of forty.
 */
const tonesFor = (colors: Colors): Record<DotTone, string> => ({
  ok: colors.ok,
  warn: colors.warn,
  crit: colors.crit,
  neutral: colors.muted,
  accent: colors.accent,
});

/**
 * Retired for status (the UI/UX guide, sections 2 and 3, approved Dec 9, 2026): a status is `StatusWords`, never a dot.
 * What is left is a notice mark on an icon that has no words beside it (the rail's recording and vault marks, a
 * Google service's mark), which waits on its own look from the owner. Never put a Dot beside words.
 */
export function Dot({
  tone = "ok",
  size = 7,
  style,
}: {
  tone?: DotTone;
  size?: number;
  style?: ViewStyle;
}) {
  const tones = tonesFor(useColors());
  return (
    <View
      aria-hidden
      style={[
        styles.dot,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: tones[tone] },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  dot: {
    flexGrow: 0,
    flexShrink: 0,
  },
});
