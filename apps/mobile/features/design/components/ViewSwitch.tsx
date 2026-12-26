import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { leading as lineHeightOf } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { SketchBox } from "./sketch/SketchBox";
import { Text } from "./Text";
import { TouchSlop } from "./TouchSlop";

/**
 * One of a few views, or one answer of two or three: the words in a row, the
 * current one behind a highlighter (UI guide, 3-components "View switch"; Dev,
 * 2026-12-24, replacing the pencil underline: "not a fan of underlined words
 * that much anymore"). The highlighter means picked, here as everywhere.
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
  minOptionWidth,
  labelSize,
  onChosenLayout,
}: {
  options: ReadonlyArray<ViewSwitchOption<T>>;
  /** `null` when the current view is none of these, so no word is marked. */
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
  /** As wide as a finger needs where a word alone is not: "Tex" on a phone. */
  minOptionWidth?: number;
  /** The words' size where a phone's bar draws them larger; the `ui` size otherwise. */
  labelSize?: number;
  /** Where the chosen word sits in the row, so a row that scrolls sideways can start with it in view. */
  onChosenLayout?: (x: number) => void;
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
          minWidth={minOptionWidth}
          labelSize={labelSize}
          onPress={() => onChange(option.value)}
          onLayoutX={option.value === value ? onChosenLayout : undefined}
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
  minWidth,
  labelSize,
  onLayoutX,
}: {
  option: ViewSwitchOption<T>;
  on: boolean;
  tab: boolean;
  disabled: boolean;
  onPress: () => void;
  testID?: string;
  minHeight?: number;
  minWidth?: number;
  labelSize?: number;
  onLayoutX?: (x: number) => void;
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
      onLayout={onLayoutX === undefined ? undefined : (event) => onLayoutX(event.nativeEvent.layout.x)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      // The words are small; the target is not (every press target is 44 on touch).
      hitSlop={{ top: 12, bottom: 12, left: 6, right: 6 }}
      style={({ pressed }) => [
        minHeight !== undefined && { minHeight, justifyContent: "center" },
        minWidth !== undefined && { minWidth, alignItems: "center" },
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
      testID={testID}
    >
      <TouchSlop y={minHeight === undefined ? 10 : 0} x={6} />
      {/* The word is measured by its box, and the highlighter is drawn behind the chosen one only (as `SwipeChoice` does). */}
      <SketchBox look={on ? "pick" : null} color={colors.pickWash} seed={option.label} style={styles.wordBox} testID={testID === undefined ? undefined : `${testID}-word`}>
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
    // Plain words in a row, 22 apart: no track, no raised segment.
    row: { flexDirection: "row", alignItems: "center", flexShrink: 0, gap: 22 },
    wrap: { flexWrap: "wrap", flexShrink: 1, rowGap: 8 },
    word: { color: colors.muted, fontVariant: ["tabular-nums"] },
    wordHover: { color: colors.text },
    wordOn: { color: colors.pickInk, fontWeight: "600" },
    // The room the highlighter reaches past the word, given back so the words stay where they were.
    wordBox: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 24, paddingHorizontal: 6, marginHorizontal: -6 },
    pressed: { opacity: 0.82 },
    disabled: { opacity: 0.45 },
  });
