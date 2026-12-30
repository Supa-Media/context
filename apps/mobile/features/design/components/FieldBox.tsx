import { useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import { StyleSheet, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import { useFieldEdge } from "../fieldEdge";
import { useFieldFont } from "../fieldFont";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { fonts, pointerType as t, radii, space } from "../tokens";
import { INPUT_HEIGHT, useFieldSize, type InputSize } from "./Input";

export interface FieldBoxProps extends Omit<TextInputProps, "accessibilityLabel"> {
  /** The field's name for a screen reader: this box draws no label. */
  label: string;
  /** `TextField`'s sizes; every one is 48 on a phone. */
  size?: InputSize;
  /** In the box before the words: tags, a country, the fixed start of an address. */
  before?: ReactNode;
  /** In the box after the words, like a clear button. */
  after?: ReactNode;
  /** The box grows line by line as what is in it wraps. */
  wraps?: boolean;
  /** What is in the box is the answer, so there is nothing to type: the field goes and the edge stays accent. */
  answered?: boolean;
  /** What is in the box was refused: its edge is red, whoever has the caret, until the caller clears it. */
  invalid?: boolean;
  /** Reaches the field, to put the cursor back in it once something in the box was pressed away. */
  ref?: Ref<TextInput>;
  /** Where the box sits. Its edge, corner and height are not the caller's. */
  boxStyle?: StyleProp<ViewStyle>;
}

/**
 * `TextField`'s box with more in it than words, where some of it can be pressed or is as wide as it needs to be.
 *
 * A glyph or a short answer that is only looked at is `TextField`'s own `leading` and `trailing`.
 */
export function FieldBox({ label, size: asked = "md", before, after, wraps = false, answered = false, invalid = false, ref, boxStyle, style, onFocus, onBlur, ...props }: FieldBoxProps) {
  const size = useFieldSize(asked);
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const { edge, marks } = useFieldEdge();
  const type = size === "lg" ? t.lede : t.ui;
  const fieldFont = useFieldFont(type);
  const field = useRef<TextInput>(null);
  useImperativeHandle(ref, () => field.current as TextInput);
  // The whole box is the target, as it is in `TextField`; a button in it keeps its own press.
  const toField = {
    onClick: (event: { target: Element }) => {
      if (event.target.closest("button, a, input, [role='button']") === null) field.current?.focus();
    },
  };
  return (
    <View
      {...toField}
      style={[
        styles.box,
        styles[size],
        wraps ? (size === "lg" ? styles.wrapsTouch : styles.wraps) : null,
        wraps ? { minHeight: INPUT_HEIGHT[size] } : { height: INPUT_HEIGHT[size] },
        boxStyle,
        answered ? styles.answered : invalid ? styles.invalid : edge,
      ]}
    >
      {before}
      {answered ? null : (
        <TextInput
          {...props}
          ref={field}
          accessibilityLabel={label}
          aria-invalid={invalid}
          placeholderTextColor={colors.muted}
          onFocus={(event) => {
            marks.onFocus();
            onFocus?.(event);
          }}
          onBlur={(event) => {
            marks.onBlur();
            onBlur?.(event);
          }}
          style={[styles.input, wraps ? (size === "lg" ? styles.inputWrapsTouch : styles.inputWraps) : styles.inputOne, { fontSize: type }, style, fieldFont]}
        />
      )}
      {after}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      borderWidth: 1,
      borderColor: colors.controlLine,
      borderRadius: radii.control,
    },
    sm: { paddingHorizontal: 8 },
    md: { paddingHorizontal: 10 },
    lg: { paddingHorizontal: 14 },
    // Something 24 tall leaves a 36 box 36, so the first tag moves nothing.
    wraps: { flexWrap: "wrap", paddingVertical: 5 },
    // On a phone the same goes for something 44 tall, and lines that tall need no gap between them.
    wrapsTouch: { flexWrap: "wrap", paddingVertical: 1, rowGap: 0 },
    answered: { borderColor: colors.accent },
    invalid: { borderColor: colors.crit },
    input: { flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingVertical: 0, fontFamily: fonts.body, color: colors.text, outlineStyle: "none" } as never,
    inputOne: { height: "100%", minWidth: 0 },
    inputWraps: { minWidth: 90, height: 24 },
    inputWrapsTouch: { minWidth: 90, height: 44 },
  });
