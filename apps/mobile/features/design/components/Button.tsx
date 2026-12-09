import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { Animated, Platform, Pressable, StyleSheet, View, type LayoutChangeEvent, type ViewStyle } from "react-native";
import { Path, Svg } from "react-native-svg";
import { leading, pointerType as t, radii } from "../tokens";
import { useColors, useScheme, useThemedStyles, type Colors } from "../theme";
import { seedOf, sketchStrokes } from "./sketch/sketchGeometry";
import { FocusRing } from "./FocusRing";
import { Text, type TextVariant } from "./Text";

export { PressRow } from "./PressRow";

/**
 * One Button: three sizes and three kinds (Standardized UI step 3, Dec 5,
 * 2026, per Urkel's component audit, which found 41 local buttons at eight
 * heights between 26 and 44).
 *
 * - `size`: `sm` 28 for toolbars and rows, `md` 36 for dialogs and forms (the
 *   default), `lg` 44 for a phone and full-width actions. The corner follows
 *   Input: `radii.md` (6) at 28 and 36, `radii.control` (10) at 44.
 * - `kind`: `primary` is the one default action, in the inverse fill (`white`
 *   fill, `ink` label) because `accent` is reserved for "here, active, yours";
 *   `quiet` is everything else, `.mini`'s materials; `icon` is a square that is
 *   borderless until hover, and takes its glyph from `icon`.
 * - `tone: "danger"` fills a primary red for a step that cannot be undone.
 *
 * ## The stamp
 *
 * A sized button is drawn as an inked stamp: a rounded rectangle with slightly
 * uneven edges, behind the label (`stampPath` in `sketch/sketchGeometry.ts`).
 * `primary` (and any `danger`) is that stamp solid: `accent` in light, `text`
 * in dark (where `accent` is a pale violet and not a fill), with paper-coloured
 * words. Every other `quiet` button is the same stamp as a hollow ink outline.
 * `icon` buttons are not stamped. A press stamps down: scale 0.97 and opacity
 * 0.82 for 100 ms.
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
 * is primary danger small, and the dialog trio is quiet / primary / primary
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
  danger: { kind: "primary", tone: "danger", size: "sm" },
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
/** How long a press takes to stamp down and come back up. */
const PRESS_MS = 100;
const PRESS_SCALE = 0.97;
const PRESS_OPACITY = 0.82;
const HOVER_OPACITY = 0.9;
/** Room round a stamp for its outline, which runs a little past its box. */
const STAMP_BLEED = 2;
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const GLYPH: Record<ButtonSize, number> = { sm: 14, md: 16, lg: 18 };
const radiusOf = (size: ButtonSize) => (size === "lg" ? radii.control : radii.md);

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
  onPress?: () => void;
  kind?: ButtonKind;
  size?: ButtonSize;
  tone?: "danger";
  /** The glyph of an icon button. */
  icon?: (props: { size: number; color: string }) => ReactNode;
  /** Older names; see the note above `ButtonVariant`. */
  variant?: ButtonVariant;
  disabled?: boolean;
  /** Rendered after the label — e.g. the ghost link's `↗`. */
  trailing?: ReactNode;
  /** Rendered before the label. */
  leading?: ReactNode;
  style?: ViewStyle;
  /** Defaults to `label`; set it when the label alone is not self-describing. */
  accessibilityLabel?: string;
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
  trailing,
  leading,
  style,
  accessibilityLabel,
  testID,
}: ButtonProps & { shape: Shape }) {
  const styles = useThemedStyles(makeSizedStyles);
  const colors = useColors();
  const scheme = useScheme();
  const group = useContext(ButtonGroupContext);
  const dialogSize = useContext(DialogButtonSizeContext);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const press = useRef(new Animated.Value(0)).current;
  const drawn: ButtonSize =
    size ?? group?.size ?? (shape.dialog === true ? dialogSize : null) ?? shape.size ?? "md";
  const { kind } = shape;
  const danger = shape.tone === "danger";
  const stamped = kind !== "icon";
  const solid = stamped && (kind === "primary" || danger);
  /** Primary is `accent` in light; in dark `accent` is a pale violet, so the cream `text` is the fill. */
  const fill = danger ? colors.crit : scheme === "dark" ? colors.text : colors.accent;
  const glyphColor = hovered ? styles.iconHover.color : styles.iconRest.color;

  const pressTo = (toValue: 0 | 1) =>
    Animated.timing(press, {
      toValue,
      duration: stamped ? PRESS_MS : 0,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  const pressScale = press.interpolate({ inputRange: [0, 1], outputRange: [1, stamped ? PRESS_SCALE : 1] });
  const pressOpacity = press.interpolate({ inputRange: [0, 1], outputRange: [1, PRESS_OPACITY] });
  const hoverOpacity = hovered && stamped ? HOVER_OPACITY : 1;
  const disabledOpacity = disabled ? (styles.disabled.opacity ?? 1) : 1;
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (box === null || box.width !== width || box.height !== height) setBox({ width, height });
  };

  return (
    <AnimatedPressable
      role="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => pressTo(1)}
      onPressOut={() => pressTo(0)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onLayout={onLayout}
      testID={testID}
      style={[
        styles.base,
        styles[drawn],
        kind === "icon" && { width: HEIGHT[drawn], paddingHorizontal: 0 },
        kind === "icon" && styles.icon,
        hovered && kind === "icon" && styles.iconHoverBox,
        group?.fill === "row" && styles.fill,
        group?.fill === "column" && styles.fillColumn,
        {
          transform: [{ scale: pressScale }],
          opacity: Animated.multiply(Animated.multiply(pressOpacity, hoverOpacity), disabledOpacity),
        },
        style,
      ]}
    >
      {stamped && box !== null ? (
        <Svg
          width={box.width + STAMP_BLEED * 2}
          height={box.height + STAMP_BLEED * 2}
          style={styles.stamp}
          aria-hidden
        >
          {sketchStrokes("stamp", box.width, box.height, seedOf(label), undefined, radiusOf(drawn)).map((stroke) => (
            <Path
              key="stamp"
              d={stroke.d}
              transform={`translate(${STAMP_BLEED},${STAMP_BLEED})`}
              fill={solid ? fill : "none"}
              stroke={solid ? "none" : colors.text}
              strokeWidth={stroke.width}
              strokeLinejoin="round"
            />
          ))}
        </Svg>
      ) : null}
      {kind === "icon" ? (
        icon?.({ size: GLYPH[drawn], color: glyphColor })
      ) : (
        <>
          {leading}
          <Text
            variant="mini"
            numberOfLines={1}
            style={[styles[`${drawn}Label`], { color: solid ? colors.ground : colors.text }]}
          >
            {label}
          </Text>
          {trailing}
        </>
      )}
      <FocusRing visible={focused && !disabled} radius={radiusOf(drawn)} />
    </AnimatedPressable>
  );
}

const makeSizedStyles = (colors: Colors) => StyleSheet.create({
  base: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: "transparent",
    backgroundColor: "transparent",
  },
  sm: { height: HEIGHT.sm, gap: 6, paddingHorizontal: 10, borderRadius: radiusOf("sm") },
  md: { height: HEIGHT.md, gap: 7, paddingHorizontal: 14, borderRadius: radiusOf("md") },
  lg: { height: HEIGHT.lg, gap: 8, paddingHorizontal: 18, borderRadius: radiusOf("lg") },
  smLabel: { fontSize: t.meta, lineHeight: leading(t.meta, 1.4) },
  mdLabel: { fontSize: t.ui, lineHeight: leading(t.ui, 1.4) },
  lgLabel: { fontSize: t.lede, lineHeight: leading(t.lede, 1.4) },

  /** The stamp is drawn over the whole box, out past its edge by the bleed. */
  stamp: { position: "absolute", left: -STAMP_BLEED, top: -STAMP_BLEED, pointerEvents: "none" },

  icon: { backgroundColor: "transparent" },
  iconHoverBox: { backgroundColor: colors.surface3 },
  iconRest: { color: colors.muted },
  iconHover: { color: colors.text },

  /**
   * A share of a phone sheet's action row: what is left is split evenly on
   * top of each label's own width, so "Cancel" beside "Change passphrase"
   * never cuts the longer one short.
   */
  fill: { flexGrow: 1, flexShrink: 1, flexBasis: "auto", alignSelf: "stretch" },
  /** A full-width row of a stacked sheet's actions. */
  fillColumn: { alignSelf: "stretch" },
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
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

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
        styles[variant],
        hovered && hoverStyles[variant],
        pressed && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
    >
      {leading}
      <Text
        variant={heroLabel[variant]}
        style={[
          variant === "decision" && styles.decisionLabel,
          variant === "decisionPrimary" && styles.primaryLabel,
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
  },

  /** `.btn-white` */
  white: {
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 27,
    borderRadius: radii.cta,
    backgroundColor: colors.white,
    boxShadow:
      "0 2px 0 rgba(0,0,0,.4), 0 18px 44px -18px rgba(255,255,255,.28)",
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
    backgroundColor: colors.surface3,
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

  primaryLabel: { color: colors.ink },
  decisionLabel: { color: colors.text },
  ghostLabelHover: { color: colors.text },

  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.45 },
});

const makeHoverStyles = (colors: Colors) => StyleSheet.create({
  /** The same lift `white` makes, without the glow it makes it with. */
  accent: { transform: [{ translateY: -1 }] },
  white: {
    // `.btn-white:hover{transform:translateY(-1px)}` plus the deeper glow.
    transform: [{ translateY: -1 }],
    boxShadow:
      "0 2px 0 rgba(0,0,0,.4), 0 24px 54px -18px rgba(255,255,255,.38)",
  },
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
