/**
 * The pieces a comment thread is drawn with, shared by Agent Mail's comment pane (`CommentItem.tsx`) and a project's
 * Comments section (`folderPage/panel/ProjectComments.tsx`), so the two never drift apart:
 *
 * - `CommentMessage`: one comment, its writer's face, name ("for Sayo" when a delegate wrote it), when, and its words
 *   with every `@mention` in the accent.
 * - `CommentBox`: the reply box with the send arrow. The accent hairline is the focus mark; the browser's own ring is
 *   never drawn (`design/components/Input.tsx`).
 * - `MentionPicks`: the @ list under a box, its rows from `comments/mentions.ts` (people, then bots; a delegate's hint;
 *   whoever can't open the note dimmed and not pressable).
 */

import { useState, type ReactNode, type Ref } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { Text } from "../../design/components/Text";
import { Icon } from "../../design/components/Icon";
import { pointerType, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { OwnerFace, type Face } from "../files/folderPage/Glyphs";
import type { MentionRow } from "../files/comments/mentions";
import { MentionWords } from "./CommentRow";
import { useFieldFont } from "../../design/fieldFont";

export function CommentMessage({
  face,
  name,
  forWhom,
  when,
  text,
  faceSize = 32,
  indent = false,
  testID,
}: {
  face: Face;
  name: string;
  /** The person a delegate wrote for, or null. */
  forWhom: string | null;
  when: string;
  text: string;
  faceSize?: number;
  /** A reply under the thread's first comment, indented by the face and its gap. */
  indent?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.message, indent && { marginLeft: faceSize + space.x3 }]} testID={testID}>
      <OwnerFace face={face} size={faceSize} />
      <View style={styles.grow}>
        <View style={styles.who}>
          <Text variant="tree" style={styles.whoName}>
            {name}
          </Text>
          {forWhom !== null ? <Text variant="treeMeta" style={styles.muted}>{`for ${forWhom}`}</Text> : null}
          <Text variant="treeMeta" style={styles.muted}>
            {when}
          </Text>
        </View>
        <Text style={styles.words}>
          <MentionWords text={text} style={styles.mention} />
        </Text>
      </View>
    </View>
  );
}

export function CommentBox({
  value,
  onChangeText,
  placeholder,
  label,
  canSend,
  onSend,
  onSubmit,
  onKeyPress,
  size,
  touch = false,
  inputTestID,
  sendTestID,
  inputRef,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  label: string;
  canSend: boolean;
  onSend: () => void;
  /** Enter: by default the same as Send. */
  onSubmit?: () => void;
  onKeyPress?: (key: string) => void;
  /** The words' size where the box is drawn; on a phone it is raised to 16px so the browser does not zoom (`fieldFont.ts`). */
  size: number;
  /** A phone: a 44pt key. */
  touch?: boolean;
  inputTestID: string;
  sendTestID: string;
  /** The box itself, for a caller that puts the cursor back in it (after an @ pick, or Reply). */
  inputRef?: Ref<TextInput>;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  const fieldFont = useFieldFont(size);
  return (
    <View style={[styles.box, touch && styles.boxTouch, focused && styles.boxFocused]}>
      <TextInput
        {...(inputRef === undefined ? {} : { ref: inputRef })}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...(onKeyPress === undefined ? {} : { onKeyPress: (event: { nativeEvent: { key: string } }) => onKeyPress(event.nativeEvent.key) })}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        accessibilityLabel={label}
        style={[styles.input, fieldFont]}
        onSubmitEditing={() => (onSubmit ?? (() => canSend && onSend()))()}
        // Enter keeps the cursor here: it may only pick an @name, and a sent box is ready for the next line.
        blurOnSubmit={false}
        testID={inputTestID}
      />
      <Pressable onPress={() => canSend && onSend()} disabled={!canSend} accessibilityRole="button" accessibilityLabel="Send" style={[styles.send, touch && styles.sendTouch, !canSend && styles.sendOff]} testID={sendTestID}>
        <Icon name="arrowUp" size={16} color={canSend ? colors.primaryLabel : colors.muted} />
      </Pressable>
    </View>
  );
}

export function MentionPicks({
  rows,
  none = null,
  active,
  onPick,
  faceOf,
  touch,
  testID,
  rowTestID,
}: {
  rows: readonly MentionRow[];
  /** Said in place of the rows where nobody has the name typed; null to draw nothing. */
  none?: string | null;
  /** The row the arrow keys are on, or -1. */
  active: number;
  onPick: (row: MentionRow) => void;
  faceOf: (who: string) => Face;
  /** A phone: 44pt rows. */
  touch: boolean;
  testID: string;
  rowTestID: (row: MentionRow) => string;
}): ReactNode {
  const styles = useThemedStyles(makeStyles);
  if (rows.length === 0) {
    return none === null ? null : (
      <View style={styles.picks} testID={testID}>
        <View style={[styles.pickRow, touch && styles.pickTouch]}>
          <Text variant="treeMeta" style={styles.muted} role="status">
            {none}
          </Text>
        </View>
      </View>
    );
  }
  return (
    <View style={styles.picks} testID={testID}>
      {rows.map((row, at) => (
        <Pressable
          key={row.pick}
          onPress={() => onPick(row)}
          disabled={row.disabled}
          accessibilityRole="button"
          accessibilityState={{ disabled: row.disabled }}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [
            styles.pickRow,
            touch && styles.pickTouch,
            (hovered === true || at === active) && !row.disabled && styles.hover,
            row.disabled && styles.dim,
          ]}
          testID={rowTestID(row)}
        >
          <OwnerFace face={faceOf(row.bot ? row.name : row.handle ?? row.name)} size={20} />
          <Text variant="tree" style={styles.pickName}>
            {row.name}
          </Text>
          {row.hint === null ? null : (
            <Text variant="treeMeta" style={styles.muted}>
              {row.hint.text}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
    muted: { color: colors.muted },
    message: { flexDirection: "row", gap: space.x3, alignItems: "flex-start" },
    who: { flexDirection: "row", alignItems: "baseline", gap: space.x2, flexWrap: "wrap" },
    whoName: { fontWeight: "700" },
    words: { fontSize: pointerType.ui, lineHeight: 21, color: colors.text },
    mention: { color: colors.text, fontWeight: "600" },
    box: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 42, paddingLeft: space.x3, paddingRight: 4, borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    boxTouch: { minHeight: 52 },
    boxFocused: { borderColor: colors.accent },
    input: { flex: 1, minWidth: 0, paddingVertical: space.x2, color: colors.text, outlineStyle: "none" } as never,
    send: { width: 32, height: 32, borderRadius: radii.tile, alignItems: "center", justifyContent: "center", backgroundColor: colors.primaryFill },
    sendTouch: { width: 44, height: 44, borderRadius: radii.pill },
    // At rest the key is a quiet outline with a muted arrow; it fills only when there is something to send (never a faded disc).
    sendOff: { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.lineStrong },
    picks: { borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, overflow: "hidden" },
    pickRow: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26, paddingHorizontal: space.x3, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    pickTouch: { minHeight: 44 },
    pickName: { color: colors.text, flexShrink: 1 },
    hover: { backgroundColor: colors.chrome },
    dim: { opacity: 0.35 },
  });
