import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { radii } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { Dot } from "./Dot";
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
 * One pill, chip or badge (Standardized UI step 3, Dec 6, 2026).
 *
 * Urkel's component audit found 38 local pills, 11 on this one, each with its
 * own padding, corner and wash. This is the one look: a capsule with a
 * hairline in its tone's border colour over its tone's wash, words in the
 * `pill` type. `dot` puts the 7pt status pip before the words in the same
 * tone. `onPress` makes it a button (a timing pill that opens where the time
 * went), with the hairline darkening under a pointer and the focus ring for
 * the keyboard, and nothing else changing: a pill that can be pressed is
 * still a pill, not a button wearing a pill's corner.
 */
export function Pill({
  tone = "neutral",
  children,
  leading,
  dot = false,
  dashed = false,
  flat = false,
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
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const face = (
    <>
      {dot ? <Dot tone={tone} /> : null}
      {leading}
      <Text
        variant="pill"
        style={[styles.words, styles[`${tone}Text` as const], selected && styles.selectedText]}
        {...(numberOfLines === undefined ? {} : { numberOfLines })}
      >
        {children}
      </Text>
    </>
  );
  const box = [styles.base, styles[tone], dashed && styles.dashed, flat && styles.flat, selected && styles.selected];
  if (onPress === undefined) {
    return (
      <View
        style={[...box, style]}
        testID={testID}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      >
        {face}
      </View>
    );
  }
  return (
    <Pressable
      role="button"
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      {...(expanded === undefined ? (selected ? { accessibilityState: { selected: true } } : {}) : { accessibilityState: { expanded }, "aria-expanded": expanded })}
      style={[...box, hovered && styles.hovered, style]}
      testID={testID}
    >
      {face}
      <FocusRing visible={focused} radius={radii.pill} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  base: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: "transparent",
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  words: { flexShrink: 1, minWidth: 0 },
  ok: { backgroundColor: colors.okWash, borderColor: colors.okBorder },
  warn: { backgroundColor: colors.warnWash, borderColor: colors.warnBorder },
  crit: { backgroundColor: colors.critWash, borderColor: colors.critBorder },
  neutral: { backgroundColor: colors.surface3, borderColor: colors.line },
  accent: { backgroundColor: colors.accentDim, borderColor: colors.hintBorder },
  /*
    Transparent rather than `surface3`: a dashed border over a filled chip
    reads as a filled chip with a decorated edge, and the point is that this
    one is not filled in.
  */
  dashed: { borderStyle: "dashed", borderColor: colors.lineStrong, backgroundColor: "transparent" },
  flat: { borderColor: "transparent", paddingHorizontal: 7, paddingVertical: 1 },
  selected: { backgroundColor: colors.text, borderColor: colors.text },
  selectedText: { color: colors.surface },
  /* Under a pointer only the hairline moves, so the tone still reads. */
  hovered: { borderColor: colors.lineStrong },
  okText: { color: colors.okText },
  critText: { color: colors.critText },
  warnText: { color: colors.warnText },
  neutralText: { color: colors.text2 },
  accentText: { color: colors.accentText },
});
