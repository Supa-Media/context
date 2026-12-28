import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { radii } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { useTurnedOn } from "../useEased";
import { SketchBox } from "./sketch/SketchBox";
import { StatusWords, type StatusTone } from "./StatusWords";
import { FocusRing } from "./FocusRing";
import { Text } from "./Text";

/**
 * The pill's tones: `Dot`'s, word for word.
 *
 * `crit` is here because a refusal drawn in the neutral tone is a refusal that
 * reads as a category: the Plugins list puts "Won't run here" beside "Works
 * through your files", and those are different answers that must not share a
 * chip. `accent` is the brand blue a row already uses for "here, active,
 * yours" (an invite that is yours, a step that is on); it was drawn by hand in
 * the places that needed it, at three paddings and two corners
 * (Standardized UI step 3, pills, Dec 6, 2026).
 */
export type PillTone = "ok" | "warn" | "crit" | "neutral" | "accent";

/**
 * Retired as a capsule (the owner, 2026-12-08: "NO STATUS PILLS ... HARD RULE FOR
 * ALL EVERYTHING"). Kept as a name so its 118 callers move in one change:
 * a Pill now draws as `StatusWords`, a small drawn icon and plain words. A pressable one is words you press, and a picked one
 * is swiped with the highlighter like `SwipeChoice`. New code uses `StatusWords` or
 * `SwipeChoice` directly (the Context UI/UX guide, section 3).
 */
export function Pill({
  tone = "neutral",
  children,
  leading,
  dot: _dot = false,
  dashed = false,
  flat: _flat = false,
  selected = false,
  onPress,
  accessibilityLabel,
  expanded,
  numberOfLines,
  style,
  testID,
}: {
  tone?: PillTone;
  children: ReactNode;
  /** Optional leading element, e.g. an icon. For a status pip pass `dot`. */
  leading?: ReactNode;
  /** The 7pt status pip, in the pill's tone, before the words. */
  dot?: boolean;
  /**
   * Draw the border dashed rather than solid.
   *
   * For the one state that is neither good news nor bad: something that was
   * **not measured**. A solid chip — in any tone — says a check ran and
   * returned this; a dashed one says the check could not answer, which is a
   * different claim and the one most easily mistaken for a refusal. Shape
   * rather than a fourth colour, so it survives the reader who cannot separate
   * amber from grey.
   */
  dashed?: boolean;
  /**
   * A small flat tag: the tone's wash with no hairline and less padding, for a
   * value repeated down a dense list (a project's health on every row of the
   * Projects List, the approved mock of 2026-12-04).
   */
  flat?: boolean;
  /**
   * A filter chip that is the one picked: drawn in the page's ink with the
   * page's paper for its words (the Projects List's count chips, the approved
   * mock). Only with `onPress`.
   */
  selected?: boolean;
  /** Makes the pill a button. */
  onPress?: () => void;
  accessibilityLabel?: string;
  /** For a pill that opens something under it: whether that is open. */
  expanded?: boolean;
  /** Clamp the words, for a pill in a row that must not wrap. */
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  const justPicked = useTurnedOn(selected === true);
  /*
    No pills (the owner, 2026-12-08): every Pill now draws as status words. The
    tone picks the icon, the capsule, wash, hairline and dot are gone.
    A picked filter is swiped with the highlighter like SwipeChoice. `dot`, `flat` and
    `dashed` stay in the props so callers compile; `dashed` (not measured)
    reads as quiet grey words.
  */
  const status: StatusTone = dashed ? "quiet" : statusForTone(tone);
  if (onPress === undefined) {
    return (
      <StatusWords
        tone={status}
        variant="pill"
        leading={leading}
        style={style}
        {...(numberOfLines === undefined ? {} : { numberOfLines })}
        {...(testID === undefined ? {} : { testID })}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      >
        {children}
      </StatusWords>
    );
  }
  return (
    <Pressable
      role="button"
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      {...(expanded === undefined ? (selected ? { accessibilityState: { selected: true }, "aria-pressed": true } : {}) : { accessibilityState: { expanded }, "aria-expanded": expanded })}
      style={({ pressed }) => [styles.press, pressed && styles.pressed, style]}
      testID={testID}
    >
      {selected ? (
        <SketchBox look="pick" color={colors.pickWash} seed={`choice:${typeof children === "string" ? children : tone}`} arrives={justPicked} style={styles.picked}>
          {leading}
          <Text variant="pill" style={styles.selectedText} {...(numberOfLines === undefined ? {} : { numberOfLines })}>
            {children}
          </Text>
        </SketchBox>
      ) : (
        <StatusWords tone={status} variant="pill" leading={leading} {...(numberOfLines === undefined ? {} : { numberOfLines })}>
          {children}
        </StatusWords>
      )}
      <FocusRing visible={focused} radius={radii.sm} />
    </Pressable>
  );
}

/** Pill tone to status look: the five old tones onto the status words. */
const STATUS_FOR: Record<PillTone, StatusTone> = {
  ok: "ok",
  warn: "waiting",
  crit: "blocked",
  neutral: "quiet",
  accent: "yours",
};

/** The status an old tone draws as, for a line that shows the icon apart from its words. */
export const statusForTone = (tone: PillTone): StatusTone => STATUS_FOR[tone];

const makeStyles = (colors: Colors) => StyleSheet.create({
  press: { alignSelf: "flex-start", flexShrink: 0, maxWidth: "100%" },
  pressed: { opacity: 0.82 },
  picked: { gap: 6, paddingHorizontal: 6, paddingVertical: 2 },
  selectedText: { color: colors.pickInk, fontWeight: "600" },
});
