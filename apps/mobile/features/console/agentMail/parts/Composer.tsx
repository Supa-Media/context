/**
 * The box under a chat or a thread. A new thread needs a subject and a message, as regular mail does; Send says which
 * one is missing and puts the cursor there. Enter sends with a keyboard; on a phone it is a new line.
 */

import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { useFieldFont } from "../../../design/fieldFont";
import { layout, pointerType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { AccessoryGlyph } from "../../files/AccessoryGlyph";
import { missing } from "../data/words";
import { useMailLook } from "./look";

export interface Draft {
  subject: string;
  words: string;
}
export const NO_DRAFT: Draft = { subject: "", words: "" };

/** The words' box grows with them, to six lines. */
const TALLEST = 132;

export function Composer({
  draft,
  onDraft,
  subject,
  placeholder,
  label,
  note,
  focus = false,
  onEscape,
  problem = null,
  onSend,
}: {
  draft: Draft;
  onDraft: (draft: Draft) => void;
  /** This starts a thread, so it asks for a subject. */
  subject: boolean;
  placeholder: string;
  /** Whom it goes to, for a screen reader. */
  label: string;
  /** One quiet line under the box, such as who else gets it. */
  note?: string | null;
  /** It was just asked for, so the cursor starts in it. */
  focus?: boolean;
  /** Escape puts it away, where something else opened it. */
  onEscape?: () => void;
  /** Why the words in it did not go the last time, where it was put away meanwhile. */
  problem?: string | null;
  /** Sends; answers the problem in words, or null when it went. */
  onSend: (draft: Draft) => Promise<string | null>;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const fieldFont = useFieldFont(pointerType.lede);
  const subjectField = useRef<TextInput>(null);
  const wordsField = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const [say, setSay] = useState<string | null>(problem);
  const [grown, setGrown] = useState(0);
  const least = look.compact ? 44 : 36;
  const empty = draft.words.trim() === "" && (!subject || draft.subject.trim() === "");
  const change = (next: Partial<Draft>) => {
    setSay(null);
    onDraft({ ...draft, ...next });
  };
  const send = async () => {
    if (sending) return;
    const lacks = missing({ subject: subject ? draft.subject : null, words: draft.words });
    if (lacks !== null) {
      setSay(lacks.say === "" ? null : lacks.say);
      (lacks.field === "subject" ? subjectField : wordsField).current?.focus();
      return;
    }
    setSending(true);
    setSay(null);
    const problem = await onSend(draft);
    setSending(false);
    setSay(problem);
    if (!look.compact) wordsField.current?.focus();
  };
  const marks = { onFocus: () => setFocused(true), onBlur: () => setFocused(false) };
  return (
    <View style={styles.outer}>
      <View style={[styles.box, focused && styles.boxOn]}>
        {subject ? (
          <TextInput
            ref={subjectField}
            value={draft.subject}
            onChangeText={(next) => change({ subject: next })}
            onSubmitEditing={() => wordsField.current?.focus()}
            submitBehavior="submit"
            returnKeyType="next"
            editable={!sending}
            accessibilityLabel="Subject"
            placeholder="Subject (required)"
            placeholderTextColor={colors.muted}
            style={[styles.subject, look.compact && styles.subjectTouch, fieldFont]}
            {...marks}
            testID="agent-mail-subject"
          />
        ) : null}
        <View style={[styles.line, look.compact && styles.lineTouch]}>
          <TextInput
            ref={wordsField}
            value={draft.words}
            onChangeText={(next) => change({ words: next })}
            multiline
            autoFocus={focus}
            editable={!sending}
            accessibilityLabel={label}
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            onContentSizeChange={(event) => setGrown(Math.ceil(event.nativeEvent.contentSize.height))}
            onKeyPress={(event) => {
              const key = event.nativeEvent as typeof event.nativeEvent & { shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
              if (key.key === "Escape" && onEscape !== undefined) {
                event.preventDefault();
                return onEscape();
              }
              // Enter that picks a word in an input method (229) is not a send.
              if (look.compact || key.key !== "Enter" || key.shiftKey === true || key.isComposing === true || key.keyCode === 229) return;
              event.preventDefault();
              void send();
            }}
            style={[styles.words, { paddingVertical: look.compact ? 11 : 7, height: draft.words === "" ? least : Math.min(TALLEST, Math.max(least, grown)) }, fieldFont]}
            {...marks}
            testID="agent-mail-words"
          />
          <Pressable
            onPress={() => void send()}
            disabled={empty || sending}
            role="button"
            accessibilityLabel={sending ? "Sending" : "Send"}
            aria-disabled={empty || sending}
            aria-busy={sending}
            hitSlop={(layout.minTouchTarget - least) / 2}
            style={[styles.send, { width: least, height: least }, empty && styles.sendOff]}
            testID="agent-mail-send"
          >
            {sending ? <ActivityIndicator size="small" color={colors.primaryLabel} /> : <AccessoryGlyph name="mail" size={18} color={empty ? colors.muted : colors.primaryLabel} />}
          </Pressable>
        </View>
      </View>
      {say === null ? null : (
        <Text role="alert" style={[styles.note, styles.say]} testID="agent-mail-say">
          {say}
        </Text>
      )}
      {note == null ? null : <Text style={styles.note}>{note}</Text>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    outer: { flexShrink: 0 },
    box: { borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.tile, backgroundColor: colors.surface },
    boxOn: { borderColor: colors.muted },
    subject: { height: 42, paddingHorizontal: space.x4, borderBottomWidth: 1, borderBottomColor: colors.line, fontSize: pointerType.lede, fontWeight: "600", color: colors.text, outlineStyle: "none" } as never,
    subjectTouch: { height: 48 },
    line: { flexDirection: "row", alignItems: "flex-end", gap: space.x2, padding: 7, paddingLeft: space.x4 },
    lineTouch: { padding: space.x1, paddingLeft: space.x4 },
    words: { flex: 1, minWidth: 0, fontSize: pointerType.lede, lineHeight: 22, color: colors.text, outlineStyle: "none" } as never,
    send: { alignItems: "center", justifyContent: "center", flexShrink: 0, borderRadius: radii.control, backgroundColor: colors.primaryFill },
    // At rest an outline with a quiet mark, filled once there is something to send: never a faded key.
    sendOff: { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.lineStrong },
    note: { fontSize: pointerType.meta, lineHeight: 18, color: colors.muted, paddingTop: space.x2, paddingHorizontal: space.x4 },
    say: { color: colors.warnText },
  });
