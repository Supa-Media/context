import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { SketchBox } from "./sketch/SketchBox";
import type { SketchLook } from "./sketch/sketchGeometry";
import { Text, type TextVariant } from "./Text";

/**
 * How a status reads (Sayo, 2026-12-08, the hard rule in the UI/UX guide, sections 2 and 7: "no status pills,
 * anywhere"): plain words with a coloured pencil mark, never a capsule, badge, tinted tag or coloured dot.
 *
 * - `ok` (on track): a green pencil underline.
 * - `waiting`: an amber pencil underline; the words say on whom ("Waiting on Lin").
 * - `blocked` (or failed): a red highlighter swipe behind the words, kept rare.
 * - `done`: plain grey words, no mark.
 *
 * The words say what is needed ("Blocked: no crane quote", not "Blocked"). The mark is `SketchMark`'s own underline
 * or marker, seeded by the words so one status keeps one drawing.
 */
export type StatusTone = "ok" | "waiting" | "blocked" | "done";

const LOOK: Record<StatusTone, SketchLook | null> = { ok: "underline", waiting: "underline", blocked: "marker", done: null };

export function statusMarkColor(tone: StatusTone, colors: Colors): string {
  return tone === "ok" ? colors.ok : tone === "waiting" ? colors.warn : tone === "blocked" ? colors.crit : colors.chromeMuted;
}

export function StatusWords({
  tone,
  children,
  variant = "meta",
  numberOfLines,
  style,
  textStyle,
  testID,
}: {
  tone: StatusTone;
  /** The words; a string seeds the mark's drawing. */
  children: ReactNode;
  variant?: TextVariant;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const seed = `status:${tone}:${typeof children === "string" ? children : ""}`;
  return (
    <SketchBox look={LOOK[tone]} color={statusMarkColor(tone, colors)} seed={seed} style={[styles.box, style]} {...(testID === undefined ? {} : { testID })}>
      <Text variant={variant} {...(numberOfLines === undefined ? {} : { numberOfLines })} style={[tone === "done" ? styles.done : styles.words, textStyle]}>
        {children}
      </Text>
    </SketchBox>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // Room under the words for the underline, so it never touches the next line.
    box: { alignSelf: "flex-start", paddingBottom: 2, maxWidth: "100%" },
    words: { color: colors.text, flexShrink: 1 },
    done: { color: colors.chromeMuted, flexShrink: 1 },
  });
