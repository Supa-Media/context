/**
 * Words selected in a message open a small box beside them: write on them, or add them as they are, and they join the
 * reply (Seyi, 2026-12-23). The browser's selection is left alone, so copying still works, until the box is pressed.
 * A phone's app has no selection to read, so there this draws its children and nothing else.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { useFieldFont } from "../../../../design/fieldFont";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors, type Shadows } from "../../../../design/theme";
import { useComposerDictation } from "../../../../tex/chat/useComposerDictation";
import { quotable } from "../data/compose";
import { useMailLook } from "./look";
import { heardLine, MicKey } from "./MicKey";
import { isComposing } from "../../../../engine/composing";

/** Marks a message's words as ones that can be quoted. */
export const QUOTABLE = { dataSet: { mailWords: "" } } as object;
const WORDS = "[data-mail-words]";
/** A selection made with a finger or the keyboard is taken once it stops changing. */
const STILL_MS = 250;
const WIDEST = 320;
const EDGE = 8;
const HIGHLIGHT = "agent-mail-quote";

/** The selection as one message's words, or null: a selection that runs past a message ends with it. */
export function selectedWords(root: HTMLElement, selection: Selection | null): { range: Range; words: string } | null {
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const wordsAt = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest(WORDS) ?? null;
  const from = wordsAt(range.startContainer);
  const to = wordsAt(range.endContainer);
  const message = from ?? to;
  if (message === null || !root.contains(message)) return null;
  if (from === null) range.setStart(message, 0);
  if (to !== message) range.setEnd(message, message.childNodes.length);
  const words = quotable(from === to ? selection.toString() : range.toString());
  return words === "" ? null : { range, words };
}

interface Picked {
  range: Range;
  words: string;
}

export function QuoteLayer({ onAdd, children }: { /** Null where there is no reply to add to. */ onAdd: ((words: string, note: string) => void) | null; children: ReactNode }) {
  const root = useRef<View>(null);
  const box = useRef<View>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  /** Something is written on the words, so a press elsewhere does not lose it. */
  const written = useRef(false);
  /** The box has the cursor, or is being pressed: the browser drops the selection then, and the box stays. */
  const inBox = useRef(false);
  const on = onAdd !== null;

  useEffect(() => {
    const node = root.current as unknown as HTMLElement | null;
    if (!on || typeof document === "undefined" || node === null || typeof node.contains !== "function") return;
    let down = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      if (inBox.current || written.current) return;
      setPicked(selectedWords(node, document.getSelection()));
    };
    const soon = (wait: number) => {
      clearTimeout(timer);
      timer = setTimeout(look, wait);
    };
    const inside = (target: EventTarget | null) => (box.current as unknown as HTMLElement | null)?.contains(target as Node) === true;
    const pressed = (event: PointerEvent) => {
      down = true;
      inBox.current = inside(event.target);
    };
    const lifted = () => {
      down = false;
      soon(0);
    };
    const changed = () => {
      if (!down) soon(STILL_MS);
    };
    const escaped = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || box.current === null || isComposing(event)) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", pressed, true);
    document.addEventListener("pointerup", lifted, true);
    document.addEventListener("pointercancel", lifted, true);
    document.addEventListener("selectionchange", changed);
    // Before the page's own Escape, which would close the thread.
    document.addEventListener("keydown", escaped, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", pressed, true);
      document.removeEventListener("pointerup", lifted, true);
      document.removeEventListener("pointercancel", lifted, true);
      document.removeEventListener("selectionchange", changed);
      document.removeEventListener("keydown", escaped, true);
    };
  }, [on]);

  const close = () => {
    written.current = false;
    inBox.current = false;
    document.getSelection()?.removeAllRanges();
    setPicked(null);
  };
  return (
    <View ref={root} style={FIXED.layer}>
      {children}
      {picked === null || onAdd === null ? null : (
        <QuoteBox
          // Other words are another box: nothing written on the last ones is carried to these.
          key={picked.words}
          holder={box}
          within={root}
          picked={picked}
          onNote={(note) => void (written.current = note.trim() !== "")}
          onAdd={(note) => {
            onAdd(picked.words, note.trim());
            close();
          }}
        />
      )}
    </View>
  );
}

function QuoteBox({ holder, within, picked, onNote, onAdd }: { holder: React.RefObject<View | null>; within: React.RefObject<View | null>; picked: Picked; onNote: (note: string) => void; onAdd: (note: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const fieldFont = useFieldFont(pointerType.lede);
  const [note, setNote] = useState("");
  const [grown, setGrown] = useState(0);
  const [focused, setFocused] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null);
  const side = look.compact ? 44 : 32;
  const noteNow = useRef(note);
  const write = (next: string) => {
    noteNow.current = next;
    setNote(next);
    onNote(next);
  };
  const dictation = useComposerDictation({ getText: () => noteNow.current, setText: (update) => write(update(noteNow.current)) });
  const heard = heardLine(dictation);

  // Under the last of the words, or over the first of them where there is no room, and always on the thread.
  useEffect(() => {
    const area = within.current as unknown as HTMLElement;
    const settle = () => {
      const all = area.getBoundingClientRect();
      const lines = [...(picked.range.getClientRects?.() ?? [])];
      const [first, last] = [lines[0] ?? all, lines[lines.length - 1] ?? all];
      const height = (holder.current as unknown as HTMLElement | null)?.offsetHeight || side + 2;
      const width = Math.min(WIDEST, all.width - 2 * EDGE);
      const under = last.bottom - all.top + EDGE;
      const top = under + height > all.height - EDGE ? first.top - all.top - height - EDGE : under;
      const hold = (value: number, most: number) => Math.max(EDGE, Math.min(value, most - EDGE));
      setPlace({ top: hold(top, all.height - height), left: hold(last.left - all.left, all.width - width), width });
    };
    settle();
    area.addEventListener("scroll", settle, true);
    // The thread changes size when the window does, and when a column beside it is dragged.
    const sized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(settle);
    sized?.observe(area);
    return () => {
      area.removeEventListener("scroll", settle, true);
      sized?.disconnect();
    };
  }, [picked, within, holder, side, grown, heard === null]);

  // The browser drops the selection's own colour once the box has the cursor, so the words keep one of ours.
  useEffect(() => {
    const css = globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined;
    const Highlight = (globalThis as { Highlight?: new (range: Range) => unknown }).Highlight;
    if (!focused || css?.highlights === undefined || Highlight === undefined) return;
    const style = document.createElement("style");
    style.textContent = `::highlight(${HIGHLIGHT}){background-color:${colors.markWash}}`;
    document.head.append(style);
    css.highlights.set(HIGHLIGHT, new Highlight(picked.range));
    return () => {
      css.highlights!.delete(HIGHLIGHT);
      style.remove();
    };
  }, [picked, focused, colors.markWash]);

  const add = () => {
    if (!dictation.settleBeforeSend(() => onAdd(noteNow.current))) onAdd(noteNow.current);
  };
  return (
    <View ref={holder} style={[styles.box, place === null ? FIXED.unplaced : place]} role="group" accessibilityLabel="Reply to the selected words" testID="agent-mail-quote-box">
      {dictation.phone?.sheet}
      <View style={FIXED.line}>
        <TextInput
          value={note}
          onChangeText={write}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          multiline
          numberOfLines={1}
          accessibilityLabel="Write a reply to the selected words"
          placeholder="Write a reply"
          placeholderTextColor={colors.muted}
          onContentSizeChange={(event) => setGrown(Math.ceil(event.nativeEvent.contentSize.height))}
          onKeyPress={(event) => {
            const key = event.nativeEvent as typeof event.nativeEvent & { shiftKey?: boolean };
            if (key.key !== "Enter" || look.compact || key.shiftKey === true || isComposing(key)) return;
            event.preventDefault();
            add();
          }}
          style={[styles.words, { height: note === "" ? side : Math.min(88, Math.max(side, grown)), paddingVertical: (side - 22) / 2 }, fieldFont]}
          testID="agent-mail-quote-note"
        />
        <MicKey dictation={dictation} side={side} onPress={dictation.toggle} testID="agent-mail-quote-mic" />
        <Button kind="icon" size={look.compact ? "lg" : "sm"} label="Add to your reply" onPress={add} style={{ width: side, height: side, flexShrink: 0, alignSelf: "flex-end" }} icon={() => <Icon name="arrowUp" size={look.icon} />} testID="agent-mail-quote-add" />
      </View>
      {heard === null ? null : <Text role="status" numberOfLines={2} style={styles.heard}>{heard}</Text>}
    </View>
  );
}

const FIXED = StyleSheet.create({
  layer: { flex: 1, minHeight: 0 },
  line: { flexDirection: "row", alignItems: "flex-end", gap: 2 },
  unplaced: { opacity: 0, top: 0, left: 0, width: WIDEST },
});
const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    box: { position: "absolute", padding: space.x1, borderRadius: radii.card, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, boxShadow: shadows.floating },
    words: { flex: 1, minWidth: 0, paddingHorizontal: space.x2, fontSize: pointerType.lede, lineHeight: 22, color: colors.text, outlineStyle: "none" } as never,
    heard: { fontSize: pointerType.meta, lineHeight: 18, color: colors.muted, paddingHorizontal: space.x2, paddingBottom: space.x1 },
  });
