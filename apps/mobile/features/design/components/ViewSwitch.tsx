import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { leading as lineHeightOf } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { SketchBox } from "./sketch/SketchBox";
import { Text } from "./Text";

/**
 * One of a few views, or one answer of two or three: the words in a row, the
 * current one underlined in pencil, plain ink (UI guide, 3-components "View
 * switch"; owner, 2026-12-08: "the words, the current one underlined in
 * pencil, plain ink, replacing the grey slider").
 *
 * This is the one switch. The grey segmented tracks it replaces (the staff
 * console's chip track and window picker, the vault's track, the map bar's track, and the
 * hand-drawn tab rows in panels and dialogs) drew a raised chip in a grey
 * well; the guide lists that look under "Never".
 *
 * `role` says what it is to a screen reader: `tablist` when the words switch
 * what is shown, `radiogroup` when they answer a question in a form.
 */
export interface ViewSwitchOption<T extends string> {
  value: T;
  label: string;
  /** A number after the words, such as an unread count; null draws none. */
  count?: number | null;
  /** Something before the words, such as a small icon. */
  leading?: ReactNode;
  /** Names an option whose visible words are not its whole name. */
  accessibilityLabel?: string;
}

export function ViewSwitch<T extends string>({
  options,
  value,
  onChange,
  label,
  role = "tablist",
  disabled = false,
  wrap = false,
  style,
  testID,
  optionTestID,
  minOptionHeight,
  labelSize,
}: {
  options: ReadonlyArray<ViewSwitchOption<T>>;
  /** `null` when the current view is none of these, so no word is underlined. */
  value: T | null;
  onChange: (value: T) => void;
  /** What is being chosen, for a screen reader: "Show this folder as". */
  label: string;
  role?: "tablist" | "radiogroup";
  disabled?: boolean;
  /** Let the words wrap onto a second line on a narrow screen rather than shrink. */
  wrap?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /** Each word's test id; defaults to `${testID}-${value}`. */
  optionTestID?: (value: T) => string | undefined;
  minOptionHeight?: number;
  /** The words' size where a phone's bar draws them larger; the `ui` size otherwise. */
  labelSize?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.row, wrap && styles.wrap, style]} role={role} aria-label={label} accessibilityLabel={label} testID={testID}>
      {options.map((option) => (
        <SwitchWord
          key={option.value}
          option={option}
          on={option.value === value}
          tab={role === "tablist"}
          disabled={disabled}
          minHeight={minOptionHeight}
          labelSize={labelSize}
          onPress={() => onChange(option.value)}
          testID={optionTestID !== undefined ? optionTestID(option.value) : testID === undefined ? undefined : `${testID}-${option.value}`}
        />
      ))}
    </View>
  );
}

function SwitchWord<T extends string>({
  option,
  on,
  tab,
  disabled,
  onPress,
  testID,
  minHeight,
  labelSize,
}: {
  option: ViewSwitchOption<T>;
  on: boolean;
  tab: boolean;
  disabled: boolean;
  onPress: () => void;
  testID?: string;
  minHeight?: number;
  labelSize?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [hovered, setHovered] = useState(false);
  const count = option.count ?? null;
  const name = option.accessibilityLabel ?? (count === null ? option.label : `${option.label}, ${count}`);
  return (
    <Pressable
      role={tab ? "tab" : "radio"}
      aria-selected={tab ? on : undefined}
      aria-checked={tab ? undefined : on}
      accessibilityState={{ selected: on, checked: tab ? undefined : on, disabled }}
      accessibilityLabel={name}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      // The words are small; the target is not (every press target is 44 on touch).
      hitSlop={{ top: 12, bottom: 12, left: 6, right: 6 }}
      style={({ pressed }) => [
        minHeight !== undefined && { minHeight, justifyContent: "center" },
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
      testID={testID}
    >
      {/* The word is measured by its box, and the pencil underline is drawn under the chosen one only (as `SwipeChoice` does). */}
      <SketchBox look={on ? "underline" : null} color={colors.text} seed={option.label} style={styles.wordBox} testID={testID === undefined ? undefined : `${testID}-word`}>
        {option.leading}
        {option.label === "" ? null : (
          <Text variant="tree" numberOfLines={1} style={[styles.word, hovered && !disabled && styles.wordHover, on && styles.wordOn, labelSize !== undefined && { fontSize: labelSize, lineHeight: lineHeightOf(labelSize, 1.4) }]}>
            {option.label}
            {count === null ? "" : ` ${count}`}
          </Text>
        )}
      </SketchBox>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // Plain words in a row, 16 apart: no track, no raised segment.
    row: { flexDirection: "row", alignItems: "center", flexShrink: 0, gap: 16 },
    wrap: { flexWrap: "wrap", flexShrink: 1, rowGap: 8 },
    // The words are the `tree` text (the `ui` size); the chosen one is ink and the rest `text2`.
    word: { color: colors.text2, fontVariant: ["tabular-nums"] },
    wordHover: { color: colors.text },
    // The current one is ink at 600 as well as underlined, as the mock draws it.
    wordOn: { color: colors.text, fontWeight: "600" },
    // The underline is drawn 6 in from each side and 3 up from the bottom, so the box carries that room and gives it back, keeping the words where they were.
    wordBox: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, marginHorizontal: -6, paddingBottom: 5, marginBottom: -5 },
    pressed: { opacity: 0.82 },
    disabled: { opacity: 0.45 },
  });
