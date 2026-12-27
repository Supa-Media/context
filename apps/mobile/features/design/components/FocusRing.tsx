import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { focusFromKeyboard } from "../focusModality";
import { useThemedStyles, type Colors } from "../theme";

/**
 * The mockup's `:focus-visible{outline:2px solid var(--accent);outline-offset:3px}`.
 *
 * RN's style API has no `outline`, and RN-Web does not surface `:focus-visible`
 * to JS — so this is an absolutely positioned ring, drawn outside the control's
 * bounds, that the pressables toggle from `onFocus`/`onBlur`.
 *
 * A mouse press also focuses, and a ring on click is the thing `:focus-visible`
 * exists to prevent, so the ring asks `focusFromKeyboard` once, when the focus
 * begins, and draws only for the keyboard. Every pressable that draws this ring
 * gets that without passing anything.
 *
 * `inside` draws it just within the control's edge, for a control whose list
 * cuts off whatever is drawn past it.
 */
export function FocusRing({ visible, radius, inside = false }: { visible: boolean; radius: number; inside?: boolean }) {
  if (!visible) return null;
  return <Ring radius={radius} inside={inside} />;
}

/** Mounted when focus begins, so the modality it reads is the one that caused it. */
function Ring({ radius, inside }: { radius: number; inside: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const [fromKeyboard] = useState(focusFromKeyboard);
  if (!fromKeyboard) return null;
  return (
    <View
      aria-hidden
      style={[styles.ring, inside ? [styles.inside, { borderRadius: radius }] : { borderRadius: radius + 3 }]}
    />
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  ring: {
    position: "absolute",
    // `outline-offset: 3px`
    top: -3,
    left: -3,
    right: -3,
    bottom: -3,
    borderWidth: 2,
    borderColor: colors.accent,
    pointerEvents: "none",
  },
  // 2 and not 1: a list hides its first row's top pixel, where the line above it is.
  inside: { top: 2, left: 2, right: 2, bottom: 2 },
});
