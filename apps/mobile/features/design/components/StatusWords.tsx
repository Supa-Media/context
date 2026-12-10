import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { SketchBox } from "./sketch/SketchBox";
import type { SketchLook } from "./sketch/sketchGeometry";
import { Text, type TextVariant } from "./Text";

/**
 * How a status reads (the owner, 2026-12-08, the hard rule in the UI/UX guide, sections 2 and 7: "no status pills,
 * anywhere"): plain words with a coloured pencil mark, never a capsule, badge, tinted tag or coloured dot.
 *
 * - `ok` (on track): a green pencil underline.
 * - `waiting`: an amber pencil underline; the words say on whom ("Waiting on Lin").
 * - `blocked` (or failed): a red highlighter swipe behind the words, kept rare.
 * - `done`: plain grey words, no mark.
 * - `quiet`: a fact that is not a state (a count, a kind): secondary words, no mark.
 * - `yours`: "here, yours" in Tex blue words, no mark (blue never means a status).
 *
 * The words say what is needed ("Blocked: no crane quote", not "Blocked"). The mark is `SketchMark`'s own underline
 * or marker, seeded by the words so one status keeps one drawing. The same file lands with the lifecycle panel
 * (context#528); this copy adds `quiet`, `yours`, `leading` and `accessibilityLabel` for the old Pill callers.
 */
export type StatusTone = "ok" | "waiting" | "blocked" | "done" | "quiet" | "yours";

const LOOK: Record<StatusTone, SketchLook | null> = {
  ok: "underline",
  waiting: "underline",
  blocked: "marker",
  done: null,
  quiet: null,
  yours: null,
};

/** The pencil mark a tone draws, or none. */
export const statusMark = (tone: StatusTone): SketchLook | null => LOOK[tone];

export function statusMarkColor(tone: StatusTone, colors: Colors): string {
  return tone === "ok" ? colors.ok : tone === "waiting" ? colors.warn : tone === "blocked" ? colors.crit : colors.chromeMuted;
}

export function StatusWords({
  tone,
  children,
  variant = "meta",
  leading,
  numberOfLines,
  style,
  textStyle,
  testID,
  accessibilityLabel,
}: {
  tone: StatusTone;
  /** The words; a string seeds the mark's drawing. */
  children: ReactNode;
  variant?: TextVariant;
  /** Optional leading element, e.g. an icon. Never a dot. */
  leading?: ReactNode;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const seed = `status:${tone}:${typeof children === "string" ? children : ""}`;
  return (
    <SketchBox look={LOOK[tone]} color={statusMarkColor(tone, colors)} seed={seed} style={[styles.box, style]} {...(testID === undefined ? {} : { testID })}>
      {leading}
      <Text
        variant={variant}
        {...(numberOfLines === undefined ? {} : { numberOfLines })}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
        style={[styles[tone], textStyle]}
      >
        {children}
      </Text>
    </SketchBox>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // Room under the words for the underline, so it never touches the next line.
    // The underline is drawn 6 in from each side and 3 up from the bottom: the box carries most of that room (4 a side), so the
    // line runs nearly the words' full width and neighbouring statuses keep a gap.
    box: { alignSelf: "flex-start", paddingHorizontal: 4, paddingBottom: 4, maxWidth: "100%", gap: 6 },
    // The guide's weights (3-components mock): marked words 500, plain grey words 400, whatever the variant's own
    // weight (the old Pill callers pass `pill`, which is 600 and read heavier than the mock's plain words).
    ok: { color: colors.text, flexShrink: 1, fontWeight: "500" },
    waiting: { color: colors.text, flexShrink: 1, fontWeight: "500" },
    blocked: { color: colors.text, flexShrink: 1, fontWeight: "500" },
    done: { color: colors.chromeMuted, flexShrink: 1, fontWeight: "400" },
    quiet: { color: colors.text2, flexShrink: 1, fontWeight: "400" },
    yours: { color: colors.accentText, flexShrink: 1, fontWeight: "500" },
  });

/** The five tones the retired Pill and Dot took, onto the status marks (the UI/UX guide, section 2). */
export type LegacyTone = "ok" | "warn" | "crit" | "neutral" | "accent";

const FROM_LEGACY: Record<LegacyTone, StatusTone> = {
  ok: "ok",
  warn: "waiting",
  crit: "blocked",
  neutral: "quiet",
  accent: "yours",
};

/** A data tone written for the retired Pill or Dot, as status words' tone. */
export const statusToneOf = (tone: LegacyTone): StatusTone => FROM_LEGACY[tone];

/** The tone names data modules still compute (the retired Pill's and Dot's): read through `statusToneOf`. */
export type PillTone = LegacyTone;
export type DotTone = LegacyTone;
