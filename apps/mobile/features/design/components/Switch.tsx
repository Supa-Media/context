import { useState } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { radii } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { FocusRing } from "./FocusRing";

/** The drawn track: a small ink switch, 30 wide by 18 high. */
export const SWITCH_WIDTH = 30;
export const SWITCH_HEIGHT = 18;
/** The knob is 14 with a 2px inset on every side: 18 − 2 × 2 = 14 high, and the travel is the 26 inside the inset less the knob. */
export const SWITCH_KNOB = 14;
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
 * A small ink switch, not a coloured one. On is the page's ink (`text`) filled
 * with a paper (`ground`) knob; off is an outline in ink (`text`) with an ink
 * knob, so it shows on light and dark grounds alike. The accent and the status tones are not used: a switch that turned
 * green when the thing was healthy would be a status light somebody can press,
 * and the two really do come apart. The control says what you set; a pill
 * beside it says what happened.
 *
 * ## Geometry
 *
 * 30×18 with a 14px knob and a 2px inset (a 1px outline plus 1px of padding):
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
  /* A 1px outline and 1px of padding make the knob's inset 2px from the outer edge. Off has no fill: the track is the outline. */
  track: {
    width: SWITCH_WIDTH,
    height: SWITCH_HEIGHT,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.text,
    padding: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
  },
  trackOn: {
    backgroundColor: colors.text,
    borderColor: colors.text,
    justifyContent: "flex-end",
  },
  knob: {
    width: SWITCH_KNOB,
    height: SWITCH_KNOB,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
  },
  knobOn: {
    backgroundColor: colors.ground,
  },
  disabled: {
    opacity: 0.5,
  },
});
