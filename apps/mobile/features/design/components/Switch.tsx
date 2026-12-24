import { useState } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { radii } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { FocusRing } from "./FocusRing";
import { TouchSlop } from "./TouchSlop";

/** The drawn track: 36 wide by 22 high. */
export const SWITCH_WIDTH = 36;
export const SWITCH_HEIGHT = 22;
/** The knob is 16, with 3 of air on every side. */
export const SWITCH_KNOB = 16;
/** The press target: 44 × 44, reached with `hitSlop` so the drawn part keeps its size. */
export const SWITCH_HIT = 44;
const SWITCH_HIT_SLOP = {
  top: (SWITCH_HIT - SWITCH_HEIGHT) / 2,
  bottom: (SWITCH_HIT - SWITCH_HEIGHT) / 2,
  left: (SWITCH_HIT - SWITCH_WIDTH) / 2,
  right: (SWITCH_HIT - SWITCH_WIDTH) / 2,
};

/**
 * A switch: one thing, on or off, changed in place.
 *
 * ## Why this is not `ToggleRow`
 *
 * `Input.tsx` already has a toggle, and it is a different part doing a
 * different job: a full-width option card with a tick, a label and a detail
 * line, drawn as a `checkbox` because it is one of a set somebody is choosing
 * from. This is the trailing control on a row that has already said what it
 * is — the plugin's name is the label, and the switch is the answer. Drawing
 * that as a checkbox card would put the question twice on one row.
 *
 * ## The colours
 *
 * On is Context's blue with a paper knob; off is a grey outline with a grey
 * knob, so the two differ in fill and in side as well as in hue (the owner,
 * 2026-12-22, of the ink switch: "why are these black instead of our context
 * blue"). The status tones are not used: a switch that turned green when the
 * thing was healthy would be a status light somebody can press, and the two
 * really do come apart. The control says what you set; the words beside it say
 * what happened.
 *
 * ## Geometry
 *
 * 36×22 with a 16px knob and a 3px inset (a 1.5px outline plus 1.5px of padding):
 * the knob's travel is the padding, so there is no offset constant to keep in
 * step with the width. `hitSlop` takes the press target to 44×44 without the
 * drawn control having to grow — the same trick the icon buttons use.
 */
export function Switch({
  value,
  onValueChange,
  label,
  disabled = false,
  style,
  testID,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  /**
   * What this switch is for, in words — normally the name of the thing it
   * turns on. **Not** "on" or "off": the state is carried by `checked`, which
   * is what a screen reader reads out with it, and a label that repeats the
   * state goes stale the moment somebody presses it.
   */
  label: string;
  disabled?: boolean;
  style?: ViewStyle;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      role="switch"
      accessibilityState={{ checked: value, disabled }}
      /*
        Both, deliberately. react-native-web 0.21 no longer maps every
        `accessibilityState` key to an ARIA attribute — the same reason
        `Button` spells out `aria-checked` for its menu items — and
        `accessibilityState` is what native reads. Dropping either one loses a
        platform.
      */
      aria-checked={value}
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={SWITCH_HIT_SLOP}
      onPress={() => onValueChange(!value)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      style={[styles.hit, style]}
    >
      <TouchSlop y={SWITCH_HIT_SLOP.top} />
      <View
        aria-hidden
        testID={testID === undefined ? undefined : `${testID}-track`}
        style={[styles.track, value && styles.trackOn, disabled && styles.disabled]}
      >
        <View style={[styles.knob, value && styles.knobOn]} />
      </View>
      <FocusRing visible={focused && !disabled} radius={radii.pill} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  hit: {
    alignSelf: "flex-start",
    flexGrow: 0,
    flexShrink: 0,
  },
  /* A 1.5px outline and 1.5px of padding make the knob's inset. Off has no fill: the track is the outline. */
  track: {
    width: SWITCH_WIDTH,
    height: SWITCH_HEIGHT,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.controlLine,
    padding: 1.5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
  },
  trackOn: {
    backgroundColor: colors.switchOn,
    borderColor: colors.switchOn,
    justifyContent: "flex-end",
  },
  knob: {
    width: SWITCH_KNOB,
    height: SWITCH_KNOB,
    borderRadius: radii.pill,
    backgroundColor: colors.controlLine,
  },
  knobOn: {
    backgroundColor: colors.switchKnob,
  },
  disabled: {
    opacity: 0.5,
  },
});
