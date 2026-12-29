import { memo, useImperativeHandle, useRef, type Ref } from "react";
import { Platform, StyleSheet, TextInput, type StyleProp, type TextStyle } from "react-native";
import { asDrawn, asMarkdown, continuedLine, drawnMark, toggledLine, type Edit, type LineMark } from "../page/lineMarks";
import { fonts, layout, leading, pointerType as t } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";

/**
 * The thing this product is.
 *
 * A meeting recorder people keep is a **notepad first**: you open it, you hit
 * record, and you type your own sparse notes while the meeting happens. The
 * enhanced note afterwards follows the shape of whatever you bothered to write
 * down. So this control is the screen, and everything else on it is furniture
 * around it.
 *
 * ## The one rule, and the whole reason this is its own file
 *
 * **Typing is never interrupted by anything arriving from anywhere.** Transcript
 * segments land while somebody is mid-word; a sync settles; the elapsed clock
 * ticks once a second. None of those may move the caret, reset the selection,
 * drop a character, or scroll the view.
 *
 * The way that is guaranteed here is structural rather than careful:
 *
 * 1. **This component is uncontrolled.** `defaultValue` seeds it once; there is
 *    no `value` prop. A controlled input round-trips every keystroke through
 *    the store and back, and on React Native that is exactly how a fast typist
 *    loses characters and how an autocorrect suggestion gets reverted mid-word.
 *    The store is *told* what was typed; it never tells the input.
 * 2. **It is `memo`'d on props that do not change.** `onChangeText` is the only
 *    one that could, and the caller holds it in a `useCallback`, so a segment
 *    arriving re-renders the screen around this control and re-renders *this*
 *    control not at all. `meetingsTyping.test.ts` asserts the render count, not
 *    the appearance, because appearance is what a broken version also gets
 *    right at rest.
 * 3. **Nothing in this file reads the session.** There is no path by which a
 *    transcript could reach it, which is stronger than a rule saying it must
 *    not.
 *
 * The mockup makes the same argument visually: the transcript is reduced to a
 * status chip at the bottom of the screen rather than a scrolling column,
 * precisely so that nothing about it can compete with the caret.
 *
 * ## Why the text is Markdown and is not rendered as Markdown
 *
 * It lands in the customer's own bucket as Markdown (non-negotiable #3) and it
 * is *theirs* — "never rewritten by the enhancement pass". Live preview is a
 * CodeMirror surface in this app (`console/files/LiveEditor`), which is a
 * WebView on a phone; putting one under a meeting's notepad would mean typing
 * into a WebView while the app is trying not to drop a frame. Plain text with a
 * monospace-free reading face is what a person actually wants at speed, and the
 * note is rendered properly everywhere it is read afterwards. The one thing it
 * draws is a list's own mark, a bullet for its dash (`asDrawn`): what is saved
 * is still the Markdown.
 */
export interface NotesPadProps {
  /** Seeds the control once. Later changes are ignored — see rule 1. */
  initialValue: string;
  /** Must be stable across renders. Hold it in a `useCallback`. */
  onChangeText: (text: string) => void;
  /** Focus on mount. True on the live screen: the notepad is the screen. */
  autoFocus?: boolean;
  editable?: boolean;
  placeholder?: string;
  /**
   * Layout for a caller that is not the live screen.
   *
   * Merged *after* the pad's own style, so a caller overrides the geometry —
   * `flex: 1` and the reading margin are right for a control that is the whole
   * screen and wrong for one inside a card on `MeetingPage`. The type
   * face, the size and the colours are not offered: the human's notes read the
   * same wherever they are typed.
   *
   * **It must be stable across renders**, like `onChangeText`, or it is the
   * prop that re-renders a memoised input while somebody is typing into it.
   * Hold it in a `StyleSheet` (a `useThemedStyles` result is one), never as an
   * object literal in JSX.
   */
  style?: StyleProp<TextStyle>;
  /**
   * As tall as what is in it, for a page that scrolls as one (web only: an app
   * keeps its own scroller, whose caret the keyboard is known to follow).
   */
  grows?: boolean;
  /** Changes made for the person rather than typed: a list's mark, from the keys over the keyboard. */
  controls?: Ref<NotesPadControls>;
  testID?: string;
}

export interface NotesPadControls {
  mark(mark: LineMark): void;
  focus(): void;
}

function NotesPadImpl({
  initialValue,
  onChangeText,
  autoFocus = false,
  editable = true,
  placeholder = "Type your notes…",
  style,
  grows = false,
  controls,
  testID,
}: NotesPadProps) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  /*
    Held so the seed cannot change identity across a re-render of a parent that
    passes a fresh string. `defaultValue` is only read on mount, so this is
    belt and braces — but the belt is what makes it impossible for a future
    caller to reintroduce the bug by passing `session.notes` straight through.
  */
  const seed = useRef(asDrawn(initialValue)).current;

  /*
    Still uncontrolled. What is in the field and where the caret is are kept in
    refs, so a list's mark can be put in without a render: the box is written
    to directly, the way the person's own typing writes to it.
  */
  const box = useRef<TextInput | null>(null);
  const text = useRef(seed);
  const caret = useRef({ start: seed.length, end: seed.length });
  /** Set while `put` writes, which the field reports back as if it had been typed. */
  const putting = useRef(false);
  /** Set while the browser steps back or forward: what it puts back was already drawn, and drawing it again ends the redo. */
  const stepping = useRef(false);
  const fit = () => {
    if (!grows || Platform.OS !== "web") return;
    const node = box.current as unknown as HTMLTextAreaElement | null;
    if (node === null || node.style === undefined) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  };
  const put = (edit: Edit) => {
    text.current = edit.text;
    caret.current = { start: edit.caret, end: edit.caret };
    if (Platform.OS === "web") {
      const node = box.current as unknown as HTMLTextAreaElement | null;
      if (node !== null) {
        putting.current = true;
        writeUndoably(node, edit.text);
        putting.current = false;
        node.setSelectionRange(edit.caret, edit.caret);
      }
    } else {
      box.current?.setNativeProps({ text: edit.text, selection: { start: edit.caret, end: edit.caret } });
    }
    fit();
    onChangeText(asMarkdown(edit.text));
  };
  useImperativeHandle(controls, () => ({
    mark: (mark) => put(toggledLine(text.current, caret.current.start, mark)),
    focus: () => box.current?.focus(),
  }));
  const typed = (next: string) => {
    if (putting.current) return;
    // Return at the end of a list's line starts the next one, as it does in a note.
    const edit = stepping.current ? null : (continuedLine(text.current, next) ?? drawnMark(text.current, next));
    if (edit !== null) return put(edit);
    text.current = next;
    fit();
    onChangeText(asMarkdown(next));
  };

  return (
    <TextInput
      ref={(node) => {
        box.current = node;
        fit();
      }}
      testID={testID}
      defaultValue={seed}
      onChange={(event) => {
        stepping.current = /^history/.test((event.nativeEvent as { inputType?: string }).inputType ?? "");
      }}
      onChangeText={typed}
      onSelectionChange={(event) => {
        caret.current = event.nativeEvent.selection;
      }}
      autoFocus={autoFocus}
      editable={editable}
      multiline
      // The keyboard's Return key inserts a newline rather than submitting:
      // this is a document, not a field.
      blurOnSubmit={false}
      textAlignVertical="top"
      scrollEnabled={!grows || Platform.OS !== "web"}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      // Every one of these is off because this is prose somebody is taking down
      // at speed, in their own shorthand, with names and jargon in it.
      // Autocorrect rewriting a surname mid-meeting is the single most annoying
      // thing a notepad can do.
      autoCorrect={false}
      autoCapitalize="sentences"
      spellCheck={false}
      accessibilityLabel="Your notes for this meeting"
      style={[styles.pad, grows && Platform.OS === "web" && styles.grows, style]}
    />
  );
}

/**
 * Put `next` in a browser's field as an edit of the person's own, so undo
 * steps back over it and on to what they typed before. Writing `value` clears
 * the whole history, and with it the way back to a sentence just deleted.
 */
function writeUndoably(node: HTMLTextAreaElement, next: string): void {
  const was = node.value;
  let from = 0;
  while (from < was.length && from < next.length && was[from] === next[from]) from += 1;
  let same = 0;
  while (same < was.length - from && same < next.length - from && was[was.length - 1 - same] === next[next.length - 1 - same]) same += 1;
  const words = next.slice(from, next.length - same);
  if (node.ownerDocument.activeElement === node && typeof node.ownerDocument.execCommand === "function") {
    node.setSelectionRange(from, was.length - same);
    node.ownerDocument.execCommand(words === "" ? "delete" : "insertText", false, words);
  }
  if (node.value !== next) node.value = next;
}

/**
 * Memoised on identity.
 *
 * The default comparison is exactly right here: `initialValue` is read once and
 * every other prop is a primitive or a stable callback, so the only thing that
 * can re-render this control is the caller genuinely changing one of them.
 */
export const NotesPad = memo(NotesPadImpl);

const makeStyles = (colors: Colors) => StyleSheet.create({
  // Its height is what `fit` measured: shared out among the page's rows, it would stay where it started.
  grows: { flex: undefined, flexGrow: 0, flexShrink: 0, flexBasis: "auto" },
  pad: {
    flex: 1,
    // The reading measure every band on a note screen shares — the editor's own
    // padding, the breadcrumb, the notices — so the first character of the
    // notes lines up with the title above it.
    paddingHorizontal: layout.readingMargin,
    paddingTop: 4,
    fontFamily: fonts.body,
    fontSize: t.body,
    lineHeight: leading(t.body, 1.62),
    color: colors.text,
    // RN Web draws a focus ring on a `TextInput`; the pad *is* the screen, so a
    // ring around the whole of it is noise. Focus is unmistakable here — the
    // caret is in it and the keyboard is up. A zero width alone is not enough:
    // Safari draws its `auto` ring whatever the width, so `outlineStyle` says
    // `none` too, cast because React Native's `TextStyle` types only
    // solid/dotted/dashed.
    outlineWidth: 0,
    // Safari draws its focus ring whatever the width; only `none` stops it.
    outlineStyle: "none" as never,
  },
});
