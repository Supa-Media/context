import { useState } from "react";
import { Pressable, StyleSheet, type StyleProp, type TextStyle } from "react-native";
import { pointerType as t } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { Text } from "./Text";

/**
 * A secondary action drawn as words: link blue (#3B5BDB on paper, #657CE6 on
 * the dark board), regular weight, with no underline until hover or keyboard focus
 * (Sayo's pick, Dec 8; UI guide 3-components, "A way out or a lighter
 * action") — "What is the difference?", "Change email →", "I'll do this
 * later".
 *
 * It exists because the alternative in use was `Button variant="ghost"`, which
 * renders a bare label with no colour, no underline and no box. Beside a
 * filled primary it read as loose text floating in the row rather than as
 * something to press — the "floating Skip for now" of the onboarding review.
 * A link says what it is on sight, and sits on the same baseline as the button
 * beside it.
 *
 * `tone="quiet"` is the way out on a one-question page (sign-in, the Text Tex
 * handoff): grey words with no underline until hover or keyboard focus, as in
 * the sign-in sketch Sayo picked (Dec 8, "looks lovely"; Dec 9 via Billy,
 * t_cr3p: "quiet grey links with no underline until hover"). It is pressable
 * at 44 tall.
 */
export function TextLink({
  label,
  onPress,
  disabled = false,
  accessibilityLabel,
  style,
  testID,
  tone = "accent",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<TextStyle>;
  testID?: string;
  tone?: "accent" | "quiet";
}) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  if (tone === "quiet") {
    return (
      <Pressable
        role="link"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled }}
        aria-disabled={disabled}
        disabled={disabled}
        onPress={onPress}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={({ pressed }) => [styles.quietBox, pressed && styles.pressed, disabled && styles.disabled]}
        testID={testID}
      >
        <Text style={[styles.quiet, (hovered || focused) && styles.quietHover, style]}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <Text
      role="link"
      accessibilityState={{ disabled }}
      aria-disabled={disabled}
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={disabled ? undefined : onPress}
      // Text has no hover props in its types; react-native-web forwards these to the element.
      {...({
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
        // It takes keyboard focus, so Enter presses it; a Text's `onPress` hears a pointer only.
        onKeyDown: (event: { key: string; preventDefault: () => void }) => {
          if (event.key !== "Enter" || disabled) return;
          event.preventDefault();
          onPress();
        },
      } as object)}
      style={[styles.link, (hovered || focused) && !disabled && styles.linkHover, disabled && styles.disabled, style]}
      testID={testID}
    >
      {label}
    </Text>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    link: {
      fontSize: t.ui,
      fontWeight: "400",
      color: colors.noteLink,
      textDecorationLine: "none",
      paddingVertical: 8,
    },
    linkHover: { textDecorationLine: "underline" },
    quietBox: { minHeight: 44, justifyContent: "center", alignSelf: "center" },
    quiet: { fontSize: t.ui, fontWeight: "500", color: colors.muted },
    quietHover: { color: colors.text2 },
    pressed: { opacity: 0.82 },
    disabled: { opacity: 0.5 },
  });
