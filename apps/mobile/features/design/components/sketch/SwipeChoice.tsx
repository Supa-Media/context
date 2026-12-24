import type { ReactNode } from "react";
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { fonts, pointerType, space } from "../../tokens";
import { useColors, useThemedStyles, type Colors } from "../../theme";
import { Text } from "../Text";
import { TouchSlop } from "../TouchSlop";
import { SketchBox } from "./SketchBox";

/**
 * One choice in a row of filters or scopes: plain words while off, swiped with
 * a highlighter while on (the owner, 2026-12-22, replacing the pencil loop:
 * "not really a fan of the circled look anymore ... how does highlight look
 * here", then "this highlight looks fire"). Yellow on paper; on the dark board
 * a deep blue, where yellow behind light words goes muddy. No capsule either
 * way, so the row reads as words on paper with the chosen one marked.
 */
export function SwipeChoice({
  label,
  on,
  onPress,
  after,
  style,
  accessibilityLabel,
  radio = false,
  disabled = false,
  testID,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  /** Anything after the words, like a count. */
  after?: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  /** One of a radio group (its parent is `role="radiogroup"`): announced as a radio, checked when on. */
  radio?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={{ top: 7, bottom: 7, left: 3, right: 3 }}
      {...(radio ? { role: "radio" as const, "aria-checked": on } : { accessibilityRole: "button" as const, accessibilityState: { selected: on }, "aria-pressed": on })}
      {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      style={({ pressed }) => (pressed ? styles.pressed : null)}
      {...(testID === undefined ? {} : { testID })}
    >
      <TouchSlop y={7} x={3} />
      <SketchBox look={on ? "pick" : null} color={colors.pickWash} seed={`choice:${label}`} style={[styles.choice, style]}>
        <Text style={[styles.label, on ? styles.labelOn : null]} numberOfLines={1}>
          {label}
        </Text>
        {after}
      </SketchBox>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    choice: { minHeight: 30, gap: space.x1 + 2, paddingHorizontal: 6, justifyContent: "center" },
    label: { fontFamily: fonts.body, fontSize: pointerType.ui, color: colors.text2 },
    labelOn: { color: colors.pickInk, fontWeight: "600" },
    pressed: { opacity: 0.6 },
  });
