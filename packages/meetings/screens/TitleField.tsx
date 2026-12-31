/** The meeting's name, typed where the note's title will stand. Seeded once and memoised, for the reason `NotesPad` is. */
import { memo, useEffect, useRef } from "react";
import { Platform, StyleSheet, TextInput } from "react-native";
import { fonts, pointerType, touchType, useColors, useFieldFont, useThemedStyles, type Colors } from "@context/sdk/screens";
import { fitWords, webNode } from "./NotesPad";

export interface TitleFieldProps {
  /** Read once. */
  readonly initialValue: string;
  /** One function for as long as the field is up, and so is `onDone`. */
  readonly onChange: (title: string) => void;
  /** Return was pressed: the name is done. */
  readonly onDone: () => void;
  readonly wide: boolean;
}

export const TitleField = memo(function TitleField({ initialValue, onChange, onDone, wide }: TitleFieldProps) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const fieldFont = useFieldFont(touchType.noteTitle);
  const seed = useRef(initialValue).current;
  const box = useRef<TextInput | null>(null);

  // Its lines change with its width and when the reading face arrives, with nothing typed.
  useEffect(() => {
    const node = webNode(box.current);
    if (node === null || typeof ResizeObserver === "undefined") return undefined;
    let width = -1;
    const seen = new ResizeObserver(() => {
      if (node.clientWidth === width) return;
      width = node.clientWidth;
      fitWords(node);
    });
    seen.observe(node);
    let here = true;
    void document.fonts?.ready.then(() => here && fitWords(node));
    return () => {
      here = false;
      seen.disconnect();
    };
  }, []);

  return (
    <TextInput
      ref={(node) => {
        box.current = node;
        fitWords(webNode(node));
      }}
      testID="meeting-title"
      defaultValue={seed}
      onChangeText={(title) => {
        fitWords(webNode(box.current));
        onChange(title);
      }}
      placeholder="New meeting"
      placeholderTextColor={colors.muted}
      // It wraps as a note's title does. Return is never a line in it: it goes on to the notes.
      multiline
      numberOfLines={1}
      scrollEnabled={false}
      blurOnSubmit
      onSubmitEditing={onDone}
      returnKeyType="done"
      autoCorrect={false}
      autoCapitalize="sentences"
      spellCheck={false}
      accessibilityLabel="The name of this meeting"
      style={[styles.title, wide && styles.wide, fieldFont]}
    />
  );
});

/** A note's own title is drawn a little tight. */
const TIGHT = -0.015;
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    title: {
      fontFamily: fonts.reading, fontSize: touchType.noteTitle, lineHeight: 34, letterSpacing: touchType.noteTitle * TIGHT, fontWeight: "600", color: colors.text,
      padding: 0, outlineWidth: 0, outlineStyle: "none" as never, ...(Platform.OS === "web" ? ({ overflow: "hidden" } as object) : null),
    },
    wide: { fontSize: pointerType.noteTitle, lineHeight: 40, letterSpacing: pointerType.noteTitle * TIGHT },
  });
