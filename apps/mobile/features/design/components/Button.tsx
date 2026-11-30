import { useState, type ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { radii } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { FocusRing } from "./FocusRing";
import { useHoverIntent } from "../useHoverIntent";
import { Text, type TextVariant } from "./Text";

/**
 * `decision` is the only shape not in the mockup, and it exists for one screen.
 *
 * The consent screen's Approve and Deny must carry **identical** visual weight —
 * a screen where refusing is a quieter, smaller, greyer control than accepting
 * is a dark pattern, whatever the copy says. Neither `.btn-white` (the hero
 * CTA, which shouts) nor `.mini` (a chip, which mumbles) can be used for both
 * halves of that pair without one of them winning. So: one shape, used twice,
 * with the words carrying the whole difference.
 *
 * `decisionPrimary` is `decision`'s box filled white, for a pair where one
 * answer is the expected next step: an invitation's Accept, on the right,
 * beside a `decision` Decline (Dev2, 2026-11-29). Same size, border and
 * radius, so saying no is exactly as easy to hit; only the fill says which
 * one is the way forward. The consent screen keeps two plain `decision`s.
 *
 * `dialog` and `dialogPrimary` are the second pair, and they exist for the
 * same class of mistake one step down. A dialog's action row is Cancel beside
 * a confirm, and it used to be `mini` beside `white` — the hero CTA — so the
 * confirm carried over twice the padding of Cancel in both axes and a label
 * 3pt larger. The two are one shape here, differing only in fill: primary is a
 * matter of weight and colour, never of size. They are a *pair*, so neither is
 * useful alone — use `dialog` for the quiet half and `dialogPrimary` for the
 * default action, and nothing else inside a dialog's action row.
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

const radiusFor: Record<ButtonVariant, number> = {
  white: radii.cta,
  accent: radii.cta,
  ghost: radii.xs,
  mini: radii.md,
  danger: radii.md,
  decision: radii.cta,
  decisionPrimary: radii.cta,
  dialog: radii.lg,
  dialogPrimary: radii.lg,
  dialogDanger: radii.lg,
};

const labelVariant: Record<ButtonVariant, TextVariant> = {
  white: "cta",
  accent: "cta",
  ghost: "ghost",
  mini: "mini",
  danger: "mini",
  decision: "cta",
  decisionPrimary: "cta",
  dialog: "mini",
  dialogPrimary: "mini",
  dialogDanger: "mini",
};

export interface ButtonProps {
  label: string;
  onPress?: () => void;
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

/**
 * The four button shapes in the mockup: the white hero CTA, the ghost link
 * beside it, the `.mini` chip used throughout the console, and its `.danger`
 * variant for Revoke / Disconnect.
 *
 * Hover and focus are both real: RN-Web fires `onHoverIn`/`onHoverOut` and
 * `onFocus`/`onBlur` on `Pressable`, so the mockup's `:hover` transitions and
 * focus outline both have somewhere to live.
 */
export function Button({
  label,
  onPress,
  variant = "mini",
  disabled = false,
  trailing,
  leading,
  style,
  accessibilityLabel,
  testID,
}: ButtonProps) {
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
        variant={labelVariant[variant]}
        style={[
          variant === "danger" && styles.dangerLabel,
          variant === "decision" && styles.decisionLabel,
          variant === "decisionPrimary" && styles.dialogPrimaryLabel,
          (variant === "dialogPrimary" || variant === "dialogDanger") && styles.dialogPrimaryLabel,
          variant === "ghost" && hovered && styles.ghostLabelHover,
        ]}
      >
        {label}
      </Text>
      {trailing}
      <FocusRing visible={focused && !disabled} radius={radiusFor[variant]} />
    </Pressable>
  );
}

/**
 * The one box every dialog action is drawn in, written once so the two halves
 * of the pair cannot drift apart.
 *
 * Between `.mini` (6/12 — a chip in a dense toolbar, too small to be the
 * default action of a modal a phone shows) and the hero CTA (14/27, which is
 * what made the confirm twice the size of Cancel). The radius is the one the
 * dialogs' own fields and wells are drawn at, so the action row belongs to the
 * card it sits in rather than to the toolbar the `mini` chip came from.
 *
 * `justifyContent` is **inert today** and is stated as such rather than
 * implied to be doing something: `base` sets `alignSelf: "flex-start"`, so
 * these buttons hug their labels and there is no free space to centre in. It
 * is here for the case `decision` already has — a caller that stretches one to
 * a width, which a phone dialog eventually will — where the label should sit
 * in the middle rather than hang off the leading edge.
 */
const DIALOG_ACTION = {
  gap: 8,
  justifyContent: "center",
  paddingVertical: 10,
  paddingHorizontal: 18,
  borderRadius: radii.lg,
  borderWidth: 1,
} as const;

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
   * THE PRIMARY CALL TO ACTION, IN THE ONE HUE THE INTERFACE SPENDS ON ITSELF.
   *
   * `white` fills with `colors.white`, which is near-white on graphite and
   * near-*black* on paper — so the landing page's main button was a black slab
   * in light mode, and the accent appeared nowhere above the fold on the one
   * page that has to say what this product is. The design canvas fills it with
   * `accent`, which `tokens.ts` reserves for "here, active, yours" and which is
   * exactly what a "start here" button is.
   *
   * It shares `cta`'s label, and that is the part that makes it work in both
   * palettes without a second thought: `cta` is drawn in `ink`, which is
   * near-black on graphite's light teal and near-white on paper's dark teal.
   * The pair inverts together.
   *
   * No glow. `white`'s `boxShadow` is a white bloom tuned for a dark ground,
   * and a coloured button does not need one to be found — it is the only
   * saturated object in its band.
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

  /** `.mini` */
  mini: {
    gap: 7,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surface3,
  },

  /** `.mini.danger` */
  danger: {
    gap: 7,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    // A solid red button, not a red-tinted box (Dev2, 2026-10-11): the press
    // that cannot be taken back is the brightest thing on its row.
    borderColor: colors.crit,
    backgroundColor: colors.crit,
  },

  /**
   * `decision` — `.mini`'s materials at the hero CTA's scale. Same border,
   * same fill, same radius for both halves of the pair; nothing here is
   * conditional on which of the two it is.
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

  /** `decisionPrimary` — `decision`'s box, `dialogPrimary`'s fill. */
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

  /**
   * `dialog` — the quiet half of a dialog's action row. `.mini`'s materials,
   * drawn at `DIALOG_ACTION`'s scale rather than a chip's.
   */
  dialog: {
    ...DIALOG_ACTION,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surface3,
  },

  /**
   * `dialogPrimary` — the default action, same box, inverted fill.
   *
   * The border is drawn in the fill colour rather than dropped: a 1pt border
   * on one half of a pair and none on the other makes the two boxes differ by
   * 2pt in each axis, which is the defect in miniature. `dialogActionSize`
   * measures `borderTopWidth` for exactly that reason.
   *
   * No `boxShadow`. The hero CTA's white glow is what makes it read as the one
   * thing on a landing page; inside a 460pt card it reads as a button that has
   * escaped from somewhere else.
   */
  dialogPrimary: {
    ...DIALOG_ACTION,
    borderColor: colors.white,
    backgroundColor: colors.white,
  },

  /**
   * `dialogDanger` — the default action of a confirmation that destroys
   * something: `dialogPrimary`'s box, filled `crit`. The pair rule holds — it
   * sits beside `dialog` at the same size — and the fill, not the size, says
   * this one cannot be undone.
   */
  dialogDanger: {
    ...DIALOG_ACTION,
    borderColor: colors.crit,
    backgroundColor: colors.crit,
  },

  dangerLabel: { color: colors.ink, fontWeight: "600" },
  dialogPrimaryLabel: { color: colors.ink },
  decisionLabel: { color: colors.text },
  ghostLabelHover: { color: colors.text },

  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.45 },
});

const makeHoverStyles = (_colors: Colors) => StyleSheet.create({
  /** The same lift `white` makes, without the glow it makes it with. */
  accent: { transform: [{ translateY: -1 }] },
  white: {
    // `.btn-white:hover{transform:translateY(-1px)}` plus the deeper glow.
    transform: [{ translateY: -1 }],
    boxShadow:
      "0 2px 0 rgba(0,0,0,.4), 0 24px 54px -18px rgba(255,255,255,.38)",
  },
  ghost: {},
  mini: { borderColor: "rgba(255,255,255,.26)" },
  danger: { opacity: 0.9 },
  // Identical hover for both halves of the consent pair, for the same reason
  // their resting state is identical.
  decision: { borderColor: "rgba(255,255,255,.26)" },
  decisionPrimary: { opacity: 0.9 },
  // The dialog pair hovers the way its materials do elsewhere: the bordered
  // half brightens its edge like `.mini`, and the filled half lifts its fill
  // slightly rather than moving — a dialog's buttons sit in a card that does
  // not move, so the hero's `translateY` would read as a wobble.
  dialog: { borderColor: "rgba(255,255,255,.26)" },
  dialogPrimary: { opacity: 0.9 },
  dialogDanger: { opacity: 0.9 },
});

/**
 * A pressable that is not a button shape — the rail entries, tree nodes, and
 * the workspace switcher. Handles hover/focus the same way so every
 * interactive surface in the console behaves alike.
 */
export function PressRow({
  children,
  onPress,
  selected = false,
  accessibilityLabel,
  role = "button",
  style,
  hoverStyle,
  selectedStyle,
  radius = radii.md,
  hitSlop,
  testID,
  ariaExpanded,
  ariaHasPopup,
  ariaChecked,
  disabled,
  onLongPress,
  delayLongPress,
  onIntent,
}: {
  children: ReactNode;
  onPress?: (event: GestureResponderEvent) => void;
  /**
   * The row is probably about to be pressed: a pointer rested on it, or a
   * finger went down on it (`useHoverIntent`). Fired before `onPress`, so
   * whatever the press will need can start on its way — a note's read, from
   * the file tree.
   */
  onIntent?: () => void;
  /**
   * A press held. Passed straight to `Pressable`.
   *
   * It used to be absent, and that was a silent bug rather than a missing
   * feature: `FolderRow` and the tree spread `useRowInteractions`' native
   * `onLongPress` into this component, which dropped it — so a long press on
   * a folder row did nothing on the native build.
   */
  onLongPress?: () => void;
  delayLongPress?: number;
  selected?: boolean;
  accessibilityLabel: string;
  role?: "button" | "tab" | "link";
  /**
   * `StyleProp`, not a bare `ViewStyle`, so a caller can layer an accent over
   * the sizing style a mode picked. The three below stay bare objects: they are
   * *states*, and each is applied whole or not at all.
   */
  style?: StyleProp<ViewStyle>;
  hoverStyle?: ViewStyle;
  selectedStyle?: ViewStyle;
  radius?: number;
  /**
   * Touch area beyond the drawn box.
   *
   * The only honest way to draw a row shorter than `layout.minTouchTarget`
   * without shipping a target shorter than it. The file tree's phone row is
   * `layout.explorerRow` — 36pt, the pitch Obsidian sets — because a 48pt row
   * is a tree that shows five folders where the reference shows eight. The
   * missing 8pt is bought back here, where nothing can see it. **Pad the
   * pressable, never the visual**, and never the other way round.
   */
  hitSlop?: PressableProps["hitSlop"];
  testID?: string;
  /**
   * For a disclosure control — the compact account trigger, so far. Both are
   * plain pass-throughs rather than derived from `role`, because most rows
   * that pass a `role` are not menus: adding them unconditionally would put
   * `aria-haspopup="false"`-shaped noise on every tab and link this component
   * draws.
   */
  ariaExpanded?: boolean;
  /**
   * Not one of `View`'s typed accessibility props (`aria-expanded` is, and is
   * declared directly below) — RN-Web still renders it
   * (`createDOMProps`'s own `ariaHasPopup`), so this is passed through the
   * same escape hatch `TabStrip.tsx`'s `mouseButtonProps` uses for a DOM
   * attribute the platform supports ahead of its own types.
   */
  ariaHasPopup?: "menu";
  /**
   * `menuitemradio`, spelled the way this component spells everything else.
   *
   * The action menu's visibility items are three mutually exclusive states, and
   * the sheet is the *only* presentation of them on a phone — so leaving the
   * state out of the accessible tree would make "which visibility is this note
   * actually on" a question the pointer layout answers and the phone does not.
   *
   * A pass-through like the two above rather than derived from `selected`:
   * `selected` already means `aria-selected` on a tab here, and the two are
   * different claims — one is "this is the tab you are looking at", the other
   * is "this is the setting in force".
   *
   * The role travels with it because the pair is only valid together: ARIA has
   * no `aria-checked` on a plain button, and `role` here is deliberately a
   * three-value union rather than the whole ARIA vocabulary.
   */
  ariaChecked?: boolean;
  /**
   * A control that is drawn and has nothing behind it.
   *
   * The breadcrumb's `‹ ›` are the case: they are dimmed in place at the ends
   * of a history rather than removed, because two controls that come and go
   * move every segment beside them — and a row whose `onPress` is simply
   * absent is inert without *saying* so, which had a screen reader announcing
   * "Go back, button" on a console with nowhere to go back to. Dimmed and
   * announced-as-available is a worse lie than absent.
   *
   * Passed to `Pressable`'s own `disabled` rather than spelled as an
   * `aria-disabled` prop beside the two above, because react-native-web's
   * `Pressable` writes that attribute *itself* from `disabled` — so a hand-set
   * one is overwritten with `undefined` and the row goes back to lying,
   * silently. It also takes the row out of the tab order, which is the other
   * half of what "there is nothing here" means.
   */
  disabled?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const intent = useHoverIntent(onIntent);

  return (
    <Pressable
      role={role}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      // `aria-selected` is set directly rather than through
      // `accessibilityState`. react-native-web 0.21 no longer maps
      // `accessibilityState.selected` to an ARIA attribute, so the previous
      // spelling emitted **nothing** — every `role="tab"` in this app was
      // unlabelled for assistive tech, silently, and a render test asserting
      // the prop was passed would still have gone green.
      aria-selected={role === "tab" ? selected : undefined}
      aria-expanded={ariaExpanded}
      {...(ariaChecked === undefined
        ? {}
        : ({ role: "menuitemradio", "aria-checked": ariaChecked } as unknown as {
            role: undefined;
          }))}
      {...(ariaHasPopup === undefined
        ? {}
        : ({ "aria-haspopup": ariaHasPopup } as unknown as { "aria-haspopup": string }))}
      hitSlop={hitSlop}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={delayLongPress}
      onHoverIn={() => {
        setHovered(true);
        intent.hoverIn();
      }}
      onHoverOut={() => {
        setHovered(false);
        intent.hoverOut();
      }}
      onPressIn={onIntent === undefined ? undefined : intent.pressIn}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      style={[style, hovered && !selected && hoverStyle, selected && selectedStyle]}
    >
      {children}
      {/*
        Not on a disabled row: a control disabled while it holds focus (`‹` at
        the start of history) never fires blur, and the ring would stay.
      */}
      <FocusRing visible={focused && !disabled} radius={radius} />
    </Pressable>
  );
}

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
