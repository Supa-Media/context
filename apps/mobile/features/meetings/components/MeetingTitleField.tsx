import { memo, useEffect, useRef } from "react";
import { Platform, StyleSheet, TextInput } from "react-native";
import { fonts, pointerType as t, touchType, tracking } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";

/**
 * The meeting's name, as a field rather than a heading.
 *
 * ## Why this did not exist, and what it cost
 *
 * `controller.setTitle` has been in this feature since the contract had a
 * `title` event, and until this component it **had no callers at all** — the
 * live screen rendered `session.title` as static text and the note screen
 * rendered it as static text, so every meeting this app has ever recorded is
 * called "New meeting". The owner's report is the shortest statement of the
 * defect: *"i can't even edit the meeting title."*
 *
 * The name is not decoration. It is the `# <title>` heading of the note, it is
 * the row somebody scans the meetings list for, and — on this app's writer — it
 * is the slug in the key the note is filed under (`meetingNotePath`). A
 * recorder that files every meeting under the same name has made its own list
 * unreadable.
 *
 * ## Uncontrolled, by the same rule `NotesPad` is
 *
 * Transcript segments land while somebody is typing. The elapsed clock ticks
 * once a second. Neither may move the caret in this field any more than it may
 * in the notepad, and the guarantee is structural rather than careful: seeded
 * once with `defaultValue`, `memo`'d on props that do not change, and the
 * store is *told* what was typed and never tells the input.
 *
 * ## An empty field is not an empty title
 *
 * `normalizeTitle` in `@context/meetings/session` collapses whitespace and
 * falls back to "Untitled meeting" for a string with nothing in it, so clearing
 * the field cannot produce a note headed `# ` or a key with an empty slug. On the
 * meeting's page that name is never typed in for somebody: the field is empty
 * and faintly says "New meeting" (the approved mock, Dev, 2026-12-27).
 */
export interface MeetingTitleFieldProps {
  /** Seeds the control once. Later changes are ignored — see above. */
  initialValue: string;
  /** Must be stable across renders. Hold it in a `useCallback`. */
  onChangeText: (text: string) => void;
  /** What an empty field says. It is saved as `normalizeTitle`'s own fallback. */
  placeholder: string;
  /** Return was pressed: the name is done. Hold it in a `useCallback`. */
  onDone: () => void;
  /** The page it is on: a note's own title is a size larger on a computer. */
  onPage: "phone" | "computer";
  testID?: string;
}

function MeetingTitleFieldImpl({
  initialValue,
  onChangeText,
  placeholder,
  onDone,
  onPage,
  testID,
}: MeetingTitleFieldProps) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const seed = useRef(initialValue).current;
  const box = useRef<TextInput | null>(null);
  // An app's field grows by itself; a browser's is told how tall its words are.
  const fit = () => {
    const node = Platform.OS === "web" ? (box.current as unknown as HTMLTextAreaElement | null) : null;
    if (node === null || node.style === undefined) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  };

  // Its lines change with its width and when the reading face arrives, with nothing typed.
  useEffect(() => {
    const node = Platform.OS === "web" ? (box.current as unknown as HTMLElement | null) : null;
    if (node === null || typeof ResizeObserver === "undefined") return undefined;
    let width = -1;
    const seen = new ResizeObserver(() => {
      if (node.clientWidth === width) return;
      width = node.clientWidth;
      fit();
    });
    seen.observe(node);
    let here = true;
    void document.fonts?.ready.then(() => { if (here) fit(); });
    return () => { here = false; seen.disconnect(); };
  }, []);

  return (
    <TextInput
      ref={(node) => {
        box.current = node;
        fit();
      }}
      testID={testID}
      defaultValue={seed}
      onChangeText={(text) => {
        fit();
        onChangeText(text);
      }}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      // It wraps as the note's own title does, so a long name is read whole.
      // Return is never a line in it: it goes on to the notes.
      multiline
      numberOfLines={1}
      scrollEnabled={false}
      blurOnSubmit
      onSubmitEditing={onDone}
      returnKeyType="done"
      // Names of people, products and projects, in somebody's own shorthand.
      // The same argument `NotesPad` makes, for the same reason.
      autoCorrect={false}
      autoCapitalize="sentences"
      spellCheck={false}
      accessibilityLabel="The name of this meeting"
      style={[styles.title, onPage === "computer" && styles.wide]}
    />
  );
}

/**
 * Memoised on identity — `initialValue` is read once, `onChangeText` is held in
 * a `useCallback` by the caller, and the rest are primitives. So a segment
 * arriving re-renders the screen around this field and this field not at all.
 */
export const MeetingTitleField = memo(MeetingTitleFieldImpl);

const makeStyles = (colors: Colors) => StyleSheet.create({
  // The heading it stands for, to the pixel: `MeetingPage`'s own `title` style.
  title: {
    fontFamily: fonts.reading,
    fontSize: touchType.noteTitle,
    lineHeight: 34,
    letterSpacing: tracking(touchType.noteTitle, -0.015),
    fontWeight: "600",
    color: colors.text,
    // Zero rather than the platform default, so the text sits where the
    // heading sat. Android gives a `TextInput` its own vertical padding.
    padding: 0,
    // RN Web draws a focus ring on a `TextInput`. The caret and the keyboard
    // are what say this is focused; a box around the meeting's name is noise.
    // Width and style both, because Safari ignores the width — see `NotesPad`.
    outlineWidth: 0,
    // Safari draws its focus ring whatever the width; only `none` stops it.
    outlineStyle: "none" as never,
    ...(Platform.OS === "web" ? ({ overflow: "hidden" } as object) : null),
  },
  wide: { fontSize: t.noteTitle, lineHeight: 40, letterSpacing: tracking(t.noteTitle, -0.015) },
});
