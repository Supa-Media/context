import { createContext, useContext, useState, type ReactNode, type Ref } from "react";
import { Platform, Pressable, StyleSheet, View, type GestureResponderEvent, type ViewStyle } from "react-native";
import { leading as lineHeightOf, pointerType as t, radii } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { hoverName } from "../hoverNames";
import { useQuickEase } from "../useEased";
import { FocusRing } from "./FocusRing";
import { TouchSlop } from "./TouchSlop";
import { Text, type TextVariant } from "./Text";

export { PressRow } from "./PressRow";

/**
 * One Button: three sizes and three kinds (Standardized UI step 3, Dec 5,
 * 2026, per Urkel's component audit, which found 41 local buttons at eight
 * heights between 26 and 44).
 *
 * - `size`: `sm` 28 for toolbars and rows, `md` 36 for dialogs and forms (the
 *   default), `lg` 44 for a phone and full-width actions. The corner follows
 *   Input: 10 at every size since the owner's 2026-12-08 pick (was 6 at 28 and 36).
 * - `kind`: `primary` is the one default action: Tex blue on paper, the cream
 *   inverse fill on the dark board (the owner, 2026-12-08). Was the inverse fill (`white`
 *   fill, `ink` label) because `accent` is reserved for "here, active, yours";
 *   `quiet` is everything else, `.mini`'s materials; `icon` is a square that is
 *   borderless until hover, and takes its glyph from `icon`.
 * - `tone: "danger"` is the ordinary outlined button with red words, whichever
 *   kind it is, the last step of a delete included: a red fill was "too extreme
 *   compared to the rest of the app" (Dev, 2026-12-24).
 *
 * Primary is a matter of weight and colour, never of size: a Cancel and a
 * confirm side by side are the same box, so saying no is as easy as yes.
 *
 * A Button inside `DialogActions` takes its size from the dialog (36 on a
 * centred card, 44 and the row's full width on a phone's sheet), so a dialog's
 * callers never pick a size of their own.
 *
 * ## The older variants
 *
 * `mini`, `danger`, `dialog`, `dialogPrimary` and `dialogDanger` are the same
 * shapes under their old names, so the 246 callers that spell them moved onto
 * the three sizes without a diff of their own: `mini` is quiet small, `danger`
 * is quiet small with red words, and the dialog trio is quiet / primary / primary
 * danger at the dialog's size. Prefer `kind` and `size` in new code.
 *
 * `white`, `accent`, `ghost`, `decision` and `decisionPrimary` stay outside the
 * three by three: the hero call to action, its ghost link, and the consent
 * screen's Approve / Deny, which must carry identical weight (a screen where
 * refusing is the smaller control is a dark pattern, whatever the copy says).
 * `decisionPrimary` is `decision`'s box filled, for an invitation's Accept.
 */
export type ButtonVariant =
  | "white"
  | "accent"
  | "ghost"
  | "mini"
  | "danger"
  | "decision"
  | "decisionPrimary"
  | "dialog"
  | "dialogPrimary"
  | "dialogDanger";

export type ButtonSize = "sm" | "md" | "lg";
export type ButtonKind = "primary" | "quiet" | "icon";

type Shape = { kind: ButtonKind; tone?: "danger"; size?: ButtonSize; dialog?: true };

/** The older names, as a kind and (where the name fixed one) a size. */
const SHAPE_OF: Partial<Record<ButtonVariant, Shape>> = {
  mini: { kind: "quiet", size: "sm" },
  danger: { kind: "quiet", tone: "danger", size: "sm" },
  dialog: { kind: "quiet", dialog: true },
  dialogPrimary: { kind: "primary", dialog: true },
  dialogDanger: { kind: "primary", tone: "danger", dialog: true },
};

type HeroVariant = "white" | "accent" | "ghost" | "decision" | "decisionPrimary";

const heroRadius: Record<HeroVariant, number> = {
  white: radii.cta,
  accent: radii.cta,
  ghost: radii.xs,
  decision: radii.cta,
  decisionPrimary: radii.cta,
};

const heroLabel: Record<HeroVariant, TextVariant> = {
  white: "cta",
  accent: "cta",
  ghost: "ghost",
  decision: "cta",
  decisionPrimary: "cta",
};

const HEIGHT: Record<ButtonSize, number> = { sm: 28, md: 36, lg: 44 };
const GLYPH: Record<ButtonSize, number> = { sm: 14, md: 16, lg: 18 };
/** What each size adds above and below to reach a 44 touch target. */
const TOUCH_SLOP: Record<ButtonSize, { top: number; bottom: number }> = {
  sm: { top: 8, bottom: 8 },
  md: { top: 4, bottom: 4 },
  lg: { top: 0, bottom: 0 },
};
/** One corner for every size: 10 (the owner, 2026-12-08, 11:33 PM ET: "a regular solid button, 10 corners"). */
const radiusOf = (_size: ButtonSize) => radii.control;

/**
 * The size a group of buttons is drawn at, and whether each fills an equal
 * share of the row. Set by `DialogActions`; nothing else needs it.
 */
export const ButtonGroupContext = createContext<{ size: ButtonSize; fill: false | "row" | "column" } | null>(null);

/**
 * The size a dialog's own actions are drawn at (36 on a card, 44 on a sheet),
 * for a `dialog*` button its caller laid out outside `DialogActions`: Move's
 * full-width confirm on a phone. Set by `Dialog`.
 */
export const DialogButtonSizeContext = createContext<ButtonSize | null>(null);

export interface ButtonProps {
  /** The words; for `kind="icon"` it is what the button announces instead. */
  label: string;
  /** Gets the press event, so a button that opens a menu can anchor it where it was pressed. */
  onPress?: (event: GestureResponderEvent) => void;
  kind?: ButtonKind;
  size?: ButtonSize;
  tone?: "danger";
  /** The glyph of an icon button, or the one before a button's words. */
  icon?: (props: { size: number; color: string }) => ReactNode;
  /** Older names; see the note above `ButtonVariant`. */
  variant?: ButtonVariant;
  disabled?: boolean;
  /** The words' size where a row of settings sets its own; the button's size decides otherwise. */
  labelSize?: number;
  /** Words too long for one line wrap, centred, and the button grows with them. Otherwise they are cut short. */
  wrap?: boolean;
  /** The words in the quiet colour, for a button that says which one is chosen now. */
  labelMuted?: boolean;
  /** Rendered after the label — e.g. the ghost link's `↗`. */
  trailing?: ReactNode;
  /** Rendered before the label. */
  leading?: ReactNode;
  style?: ViewStyle;
  /** Defaults to `label`; set it when the label alone is not self-describing. */
  accessibilityLabel?: string;
  /** For `kind="icon"`: what it says on hover, where the label also names a subject. The label otherwise. */
  tip?: string;
  /** "menu" when the button opens a menu, so a screen reader says so. */
  hasPopup?: "menu" | "dialog";
  /** Whether the menu or dialog this button opens is open right now. */
  expanded?: boolean;
  /** The button itself, for a question that gives the keyboard back to it. */
  buttonRef?: Ref<View>;
  testID?: string;
}

export function Button(props: ButtonProps) {
  const { variant, kind } = props;
  if (kind === undefined && variant !== undefined && SHAPE_OF[variant] === undefined) {
    return <HeroButton {...props} variant={variant as HeroVariant} />;
  }
  const shape: Shape = kind !== undefined ? { kind, tone: props.tone } : SHAPE_OF[variant ?? "mini"]!;
  return <SizedButton {...props} shape={shape} />;
}

function SizedButton({
  label,
  onPress,
  shape,
  size,
  icon,
  disabled = false,
  labelSize,
  wrap = false,
  labelMuted = false,
  trailing,
  leading,
  style,
  accessibilityLabel,
  tip,
  hasPopup,
  expanded,
  buttonRef,
  testID,
}: ButtonProps & { shape: Shape }) {
  const styles = useThemedStyles(makeSizedStyles);
  const group = useContext(ButtonGroupContext);
  const dialogSize = useContext(DialogButtonSizeContext);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const eased = useQuickEase();
  const drawn: ButtonSize =
    size ?? group?.size ?? (shape.dialog === true ? dialogSize : null) ?? shape.size ?? "md";
  const danger = shape.tone === "danger";
  const kind = danger && shape.kind === "primary" ? "quiet" : shape.kind;

  return (
    <Pressable
      ref={buttonRef}
      role="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      {...(hasPopup === undefined
        ? {}
        : ({ "aria-haspopup": hasPopup } as unknown as { "aria-haspopup": string }))}
      {...hoverName(tip)}
      {...(expanded === undefined ? {} : { "aria-expanded": expanded })}
      disabled={disabled}
      onPress={onPress}
      // Every press target is 44 on touch; the drawing may be smaller (UI guide, 3-components).
      hitSlop={TOUCH_SLOP[drawn]}
      {...ANSWERS_AT_ONCE}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      style={({ pressed }) => [
        styles.base,
        eased,
        styles[drawn],
        wrap && [styles.wrapping, { minHeight: HEIGHT[drawn] }],
        kind === "icon" && { width: HEIGHT[drawn], paddingHorizontal: 0 },
        styles[kind],
        hovered && kind === "quiet" && styles.quietHover,
        hovered && kind === "primary" && styles.primaryHover,
        hovered && kind === "icon" && styles.iconHoverBox,
        group?.fill === "row" && styles.fill,
        group?.fill === "column" && styles.fillColumn,
        pressed && styles.pressed,
        pressed && kind === "primary" && styles.primaryPressed,
        disabled && styles.disabled,
        disabled && kind === "primary" && styles.primaryDisabled,
        style,
      ]}
    >
      {kind === "icon" ? (
        icon?.({ size: GLYPH[drawn], color: styles.iconInk.color })
      ) : (
        <>
          {leading}
          {icon?.({
            size: drawn === "sm" ? 14 : 16,
            color: disabled && kind === "primary" ? styles.primaryDisabledLabel.color : kind === "primary" ? styles.primaryLabel.color : danger ? styles.dangerLabel.color : styles.iconInk.color,
          })}
          <Text
            variant="mini"
            numberOfLines={wrap ? undefined : 1}
            style={[
              styles[`${drawn}Label`],
              wrap && styles.wrappingLabel,
              labelSize !== undefined && { fontSize: labelSize, lineHeight: lineHeightOf(labelSize, 1.4) },
              labelMuted && styles.mutedLabel,
              kind === "primary" && styles.primaryLabel,
              danger && styles.dangerLabel,
              disabled && kind === "primary" && styles.primaryDisabledLabel,
            ]}
          >
            {label}
          </Text>
          {trailing}
        </>
      )}
      <TouchSlop y={TOUCH_SLOP[drawn].top} />
      <FocusRing visible={focused && !disabled} radius={radiusOf(drawn)} />
    </Pressable>
  );
}

/**
 * A press shows the moment it lands. A browser's `Pressable` otherwise waits, which hides a quick tap altogether. The
 * wait is there for a list that may be about to scroll, so rows keep it.
 */
const ANSWERS_AT_ONCE = Platform.OS === "web" ? ({ delayPressIn: 0 } as object) : null;

const makeSizedStyles = (colors: Colors) => StyleSheet.create({
  base: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: "transparent",
    /*
      FocusRing is the focus mark, drawn only for the keyboard. The browser's own
      outline would be a second, dark frame, and it shows for focus a sheet moves
      at load too (the main grade, 2026-12-15).
    */
    outlineStyle: "none",
  } as never,
  sm: { height: HEIGHT.sm, gap: 6, paddingHorizontal: 10, borderRadius: radiusOf("sm") },
  md: { height: HEIGHT.md, gap: 7, paddingHorizontal: 14, borderRadius: radiusOf("md") },
  lg: { height: HEIGHT.lg, gap: 8, paddingHorizontal: 18, borderRadius: radiusOf("lg") },
  smLabel: { fontSize: t.meta, lineHeight: lineHeightOf(t.meta, 1.4) },
  mdLabel: { fontSize: t.ui, lineHeight: lineHeightOf(t.ui, 1.4) },
  lgLabel: { fontSize: t.lede, lineHeight: lineHeightOf(t.lede, 1.4) },

  /** Seven above and below keeps one line inside the usual height. */
  wrapping: { height: "auto", paddingVertical: 7 },
  wrappingLabel: { flexShrink: 1, textAlign: "center" },

  mutedLabel: { color: colors.muted },

  primary: { borderColor: colors.primaryFill, backgroundColor: colors.primaryFill },
  /** A disabled primary is neutral in both themes, never a faded accent. */
  primaryDisabled: { borderColor: colors.primaryDisabledFill, backgroundColor: colors.primaryDisabledFill, opacity: 1 },
  primaryDisabledLabel: { color: colors.primaryDisabledLabel },
  primaryLabel: { color: colors.primaryLabel },
  primaryHover: { opacity: 0.9 },
  /** The main button gives by a pixel under the finger (Sayo's motion picks, UI guide 6). */
  primaryPressed: { transform: [{ translateY: 1 }] },

  // Every other action: the same button as a 1px outline, no fill (the owner, 2026-12-08).
  quiet: { borderColor: colors.lineStrong, backgroundColor: "transparent" },
  quietHover: { backgroundColor: colors.chipFill },
  dangerLabel: { color: colors.crit },

  icon: { backgroundColor: "transparent" },
  iconHoverBox: { backgroundColor: colors.chipFill },
  iconInk: { color: colors.accent },

  /**
   * An equal share of a phone dialog's action row (Dev, 2026-12-24). A label
   * that needs more than half keeps its whole width, so "Cancel" beside
   * "Change passphrase" never cuts the longer one short. Only the web can say
   * both; elsewhere the spare room is split on top of each label's width.
   */
  fill: {
    flexGrow: 1,
    flexShrink: 1,
    alignSelf: "stretch",
    ...(Platform.OS === "web" ? { flexBasis: 0, minWidth: "auto" as const } : { flexBasis: "auto" as const }),
  },
  /** A full-width row of a stacked sheet's actions. */
  fillColumn: { alignSelf: "stretch" },
  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.45 },
});

/**
 * The hero call to action, its ghost link and the consent pair, drawn as they
 * were: outside the three by three on purpose (see the note above
 * `ButtonVariant`).
 */
function HeroButton({
  label,
  onPress,
  variant,
  disabled = false,
  trailing,
  leading,
  style,
  accessibilityLabel,
  testID,
}: ButtonProps & { variant: HeroVariant }) {
  const styles = useThemedStyles(makeStyles);
  const hoverStyles = useThemedStyles(makeHoverStyles);
  // A filled hero is the main action, so it takes the primary's fill: Tex blue
  // on paper, cream on the dark board (the owner, 2026-12-08). `accent` alone
  // was the pale #8A9BF2 on dark, which the UI guide never allows as a fill,
  // and `white` alone was a black slab on paper.
  const filled = variant === "accent" || variant === "white" || variant === "decisionPrimary";
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const eased = useQuickEase();

  return (
    <Pressable
      role="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      style={({ pressed }) => [
        styles.base,
        eased,
        styles[variant],
        filled && styles.fill,
        hovered && hoverStyles[variant],
        pressed && styles.pressed,
        disabled && styles.disabled,
        disabled && filled && styles.fillDisabled,
        style,
      ]}
    >
      {leading}
      <Text
        variant={heroLabel[variant]}
        style={[
          variant === "decision" && styles.decisionLabel,
          variant === "decisionPrimary" && styles.primaryLabel,
          disabled && filled && styles.fillDisabledLabel,
          variant === "ghost" && hovered && styles.ghostLabelHover,
        ]}
      >
        {label}
      </Text>
      {trailing}
      <FocusRing visible={focused && !disabled} radius={heroRadius[variant]} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  base: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    outlineStyle: "none",
  } as never,

  /** `.btn-white` */
  white: {
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 27,
    borderRadius: radii.cta,
    backgroundColor: colors.white,
  },

  /**
   * The landing page's call to action, in the one hue the interface spends on
   * itself: `white` is a black slab on paper, so the page that has to say what
   * this product is fills its main button with `accent`. Its `cta` label is
   * drawn in `ink`, so the pair inverts together in both palettes. No glow: a
   * coloured button is the only saturated object in its band.
   */
  accent: {
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 27,
    borderRadius: radii.cta,
    backgroundColor: colors.accent,
  },

  /** `.ghost` */
  ghost: {
    gap: 9,
  },

  /**
   * `decision` — `.mini`'s materials at the hero CTA's scale. Same border,
   * same fill, same radius for both halves of the consent pair.
   */
  decision: {
    gap: 9,
    justifyContent: "center",
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: radii.cta,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },

  /** `decisionPrimary` — `decision`'s box, the primary fill. */
  decisionPrimary: {
    gap: 9,
    justifyContent: "center",
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: radii.cta,
    borderWidth: 1,
    borderColor: colors.white,
    backgroundColor: colors.white,
  },

  fill: { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill },
  fillDisabled: { backgroundColor: colors.primaryDisabledFill, borderColor: colors.primaryDisabledFill, opacity: 1 },
  fillDisabledLabel: { color: colors.primaryDisabledLabel },

  primaryLabel: { color: colors.primaryLabel },
  decisionLabel: { color: colors.text },
  ghostLabelHover: { color: colors.text },

  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.45 },
});

const makeHoverStyles = (colors: Colors) => StyleSheet.create({
  /** The same lift `white` makes, without the glow it makes it with. */
  accent: { transform: [{ translateY: -1 }] },
  /** The lift alone: a filled hero is the regular primary now, so it never glows. */
  white: { transform: [{ translateY: -1 }] },
  ghost: {},
  // Identical hover for both halves of the consent pair, for the same reason
  // their resting state is identical.
  decision: { borderColor: colors.muted },
  decisionPrimary: { opacity: 0.9 },
});

/** `.dots` — the three window pips in the console title bar. */
export function WindowDots() {
  return (
    <View style={dotStyles.row} aria-hidden>
      <View style={[dotStyles.dot, { backgroundColor: "#FF5F57" }]} />
      <View style={[dotStyles.dot, { backgroundColor: "#FEBC2E" }]} />
      <View style={[dotStyles.dot, { backgroundColor: "#28C840" }]} />
    </View>
  );
}

const dotStyles = StyleSheet.create({
  row: { flexDirection: "row", gap: 6.5 },
  dot: { width: 11, height: 11, borderRadius: 5.5 },
});
