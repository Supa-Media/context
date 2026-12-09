import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { useColors, useThemedStyles, type Colors } from "../theme";
import type { SketchLook } from "./sketch/sketchGeometry";
import { SketchBox } from "./sketch/SketchBox";
import { Text } from "./Text";

/**
 * How a status reads (Sayo, Dec 8, 2026: no status pills, anywhere).
 *
 * - `ok`: on track. Plain words over a green pencil underline.
 * - `waiting`: waiting, and the words say on whom ("Waiting on Lin"). Amber
 *   pencil underline.
 * - `blocked`: blocked or failed. A red highlighter swipe behind the words,
 *   kept rare so it still stands out.
 * - `done`: plain grey words, no mark.
 * - `quiet`: a fact that is not a state (a count, a kind). Plain secondary
 *   words, no mark.
 * - `yours`: "here, yours" in Tex blue words, no mark (blue never means a
 *   status: guide section 1).
 */
export type StatusTone = "ok" | "waiting" | "blocked" | "done" | "quiet" | "yours";

export const statusMark = (tone: StatusTone): SketchLook | null =>
  tone === "ok" || tone === "waiting" ? "underline" : tone === "blocked" ? "marker" : null;

const markColour = (colors: Colors, tone: StatusTone): string =>
  tone === "ok" ? colors.ok : tone === "waiting" ? colors.warn : colors.crit;

/**
 * One status, one look: plain words with a coloured pencil mark (the Context
 * UI/UX guide, section 3, "A status"). Never a capsule, badge, tinted tag or
 * coloured dot. Seeded by its words, so one status keeps one drawing.
 */
export function StatusWords({
  tone = "quiet",
  children,
  leading,
  numberOfLines,
  style,
  testID,
  accessibilityLabel,
}: {
  tone?: StatusTone;
  children: ReactNode;
  /** Optional leading element, e.g. an icon. Never a dot. */
  leading?: ReactNode;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const seed = `status:${typeof children === "string" ? children : tone}`;
  return (
    <SketchBox
      look={statusMark(tone)}
      color={markColour(colors, tone)}
      seed={seed}
      style={[styles.box, style]}
      {...(testID === undefined ? {} : { testID })}
    >
      {leading}
      <Text
        variant="pill"
        style={[styles.words, styles[tone]]}
        {...(numberOfLines === undefined ? {} : { numberOfLines })}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      >
        {children}
      </Text>
    </SketchBox>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: 6, alignSelf: "flex-start", maxWidth: "100%", paddingVertical: 2 },
    words: { flexShrink: 1, minWidth: 0 },
    ok: { color: colors.text },
    waiting: { color: colors.text },
    blocked: { color: colors.text },
    done: { color: colors.muted },
    quiet: { color: colors.text2 },
    yours: { color: colors.accentText },
  });
