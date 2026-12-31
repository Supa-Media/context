/**
 * Where the person types their own notes. Words and seconds arrive all the time, and none of that may move the caret, so
 * the field holds its own text: it is seeded once, memoised, and never handed a new value. A list's mark is written to
 * the box directly, the way typing is.
 */
import { memo, useImperativeHandle, useRef, type Ref } from "react";
import { Platform, StyleSheet, TextInput } from "react-native";
import { fonts, pointerType, touchType, useColors, useFieldFont, useThemedStyles, type Colors } from "@context/sdk/screens";
import { asDrawn, asMarkdown, continuedLine, drawnMark, toggledLine, type Edit, type LineMark } from "./logic/lineMarks";

const WEB = Platform.OS === "web";

export interface NotesPadKeys {
  mark(mark: LineMark): void;
  focus(): void;
}

export interface NotesPadProps {
  /** Markdown, read once. */
  readonly initialValue: string;
  /** One function for as long as the pad is up. */
  readonly onChange: (markdown: string) => void;
  readonly autoFocus: boolean;
  readonly placeholder: string;
  readonly wide: boolean;
  readonly keys: Ref<NotesPadKeys>;
  readonly testID: string;
}

export const NotesPad = memo(function NotesPad({ initialValue, onChange, autoFocus, placeholder, wide, keys, testID }: NotesPadProps) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const fieldFont = useFieldFont(touchType.body);
  const seed = useRef(asDrawn(initialValue)).current;
  const box = useRef<TextInput | null>(null);
  const text = useRef(seed);
  const caret = useRef(seed.length);
  /** While `put` writes, which the field reports back as if it had been typed. */
  const putting = useRef(false);
  /** While the browser steps back or forward: drawing again what it puts back would end the redo. */
  const stepping = useRef(false);

  const put = (edit: Edit) => {
    text.current = edit.text;
    caret.current = edit.caret;
    const area = webNode(box.current);
    if (area !== null) {
      putting.current = true;
      writeUndoably(area, edit.text);
      putting.current = false;
      area.setSelectionRange(edit.caret, edit.caret);
      fitWords(area);
    } else {
      box.current?.setNativeProps({ text: edit.text, selection: { start: edit.caret, end: edit.caret } });
    }
    onChange(asMarkdown(edit.text));
  };
  useImperativeHandle(keys, () => ({
    mark: (mark) => put(toggledLine(text.current, caret.current, mark)),
    focus: () => box.current?.focus(),
  }));
  const typed = (next: string) => {
    if (putting.current) return;
    // Return at the end of a list's line starts the next one, as it does in a note.
    const edit = stepping.current ? null : (continuedLine(text.current, next) ?? drawnMark(text.current, next));
    if (edit !== null) return put(edit);
    text.current = next;
    fitWords(webNode(box.current));
    onChange(asMarkdown(next));
  };

  return (
    <TextInput
      ref={(node) => {
        box.current = node;
        fitWords(webNode(node));
      }}
      testID={testID}
      defaultValue={seed}
      onChange={(event) => {
        stepping.current = /^history/.test((event.nativeEvent as { inputType?: string }).inputType ?? "");
      }}
      onChangeText={typed}
      onSelectionChange={(event) => {
        caret.current = event.nativeEvent.selection.start;
      }}
      autoFocus={autoFocus}
      multiline
      blurOnSubmit={false}
      textAlignVertical="top"
      // In a browser the page scrolls as one. An app keeps the pad's own scroller, whose caret the keyboard follows.
      scrollEnabled={!WEB}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      // Taken down at speed, with names and jargon: nothing may rewrite a surname mid-meeting.
      autoCorrect={false}
      autoCapitalize="sentences"
      spellCheck={false}
      accessibilityLabel="Your notes for this meeting"
      style={[styles.pad, WEB && styles.grows, wide && styles.wide, fieldFont]}
    />
  );
});

/** The box a browser draws a field in; null in an app. */
export const webNode = (field: TextInput | null): HTMLTextAreaElement | null => {
  const node = WEB ? (field as unknown as HTMLTextAreaElement | null) : null;
  return node === null || node.style === undefined ? null : node;
};

/** As tall as the words in it. An app's field grows by itself; a browser's has to be told. */
export function fitWords(node: HTMLTextAreaElement | null): void {
  if (node === null) return;
  node.style.height = "auto";
  node.style.height = `${node.scrollHeight}px`;
}

/** Writes only what changed, as an edit the browser's own Undo knows about. */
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

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The caret says this is focused, so no ring: Safari draws one whatever its width, and only `none` stops it.
    pad: { flex: 1, minHeight: 80, paddingHorizontal: 0, paddingTop: 0, fontFamily: fonts.reading, fontSize: touchType.body, lineHeight: 26, color: colors.text, outlineWidth: 0, outlineStyle: "none" as never },
    // Its height is what was measured: shared out among the page's rows, it would stay where it started.
    grows: { flex: undefined, flexGrow: 0, flexShrink: 0, flexBasis: "auto" },
    wide: { fontSize: pointerType.body, lineHeight: 24 },
  });
