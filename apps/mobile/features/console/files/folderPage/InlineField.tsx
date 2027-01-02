/** Text edited where it is drawn, in an area's side panel; whoever owns the row it sits in. */

import { useEffect, useState } from "react";
import { Platform, StyleSheet, TextInput, type TextStyle } from "react-native";
import { useFieldFont } from "../../../design/fieldFont";
import { fonts, radii } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";

/** Text that is edited where it is drawn, written when it loses focus or on Enter. */
export function InlineField({
  value,
  label,
  placeholder,
  editable,
  onCommit,
  style,
  keyboard,
  multiline = false,
  testID,
}: {
  value: string;
  label: string;
  placeholder: string;
  editable: boolean;
  onCommit: (text: string) => void;
  style: TextStyle;
  keyboard?: "phone-pad" | "email-address";
  multiline?: boolean;
  testID: string;
}) {
  const styles = useThemedStyles(makeInlineStyles);
  const colors = useColors();
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => setText(value), [value]);
  const fieldFont = useFieldFont(style.fontSize);
  const commit = () => {
    if (text.trim() !== value.trim()) onCommit(text.trim());
  };
  return (
    <TextInput
      value={text}
      onChangeText={setText}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onSubmitEditing={commit}
      editable={editable}
      multiline={multiline}
      {...(multiline ? { blurOnSubmit: true } : {})}
      {...(keyboard === undefined ? {} : { keyboardType: keyboard, autoCapitalize: "none" as const, autoCorrect: false })}
      accessibilityLabel={label}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      style={[styles.input, editable && styles.inputEditable, focused && styles.inputFocused, style, fieldFont]}
      testID={testID}
    />
  );
}

/** The field's own look, for one drawn another way beside it. */
export const makeInlineStyles = (colors: Pick<Colors, "accent" | "surface" | "text">) =>
  StyleSheet.create({
    input: {
      fontFamily: fonts.body,
      color: colors.text,
      paddingVertical: 3,
      paddingHorizontal: 6,
      marginLeft: -6,
      borderWidth: 1,
      borderColor: "transparent",
      borderRadius: radii.sm,
      ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
    },
    inputEditable: {},
    inputFocused: { borderColor: colors.accent, backgroundColor: colors.surface },
  });
