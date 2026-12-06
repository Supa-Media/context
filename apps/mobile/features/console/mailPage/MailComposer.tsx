/**
 * The box under a conversation or a thread: what the reader writes is mail, appended to the note and signed with
 * their `@handle` (`MailThread`'s `sendTo`). In a thread it can also go to the whole conversation, as Slack's "Also
 * send to the channel" does (the boards Dev2 approved, 2026-11-28).
 */

import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import { Text } from "../../design/components/Text";
import { useFieldFont } from "../../design/fieldFont";
import { pointerType, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { AccessoryGlyph } from "../files/AccessoryGlyph";

export function MailComposer({
  canWrite,
  label,
  placeholder,
  onSend,
  alsoToConversation,
  closed,
  readers,
  testID = "mail",
}: {
  canWrite: boolean;
  /** Whom it goes to, for a screen reader: "Write to Grok Bot". */
  label: string;
  placeholder: string;
  /** Sends; answers the problem in words, or null when it went. `also` is the thread box's "also send" choice. */
  onSend: (words: string, also: boolean) => Promise<string | null>;
  /** In a thread: offer to send the reply to the whole conversation too. */
  alsoToConversation?: boolean;
  /** Said in place of the placeholder when the reader may not write here, e.g. a read-only memo naming who can. */
  closed?: string;
  /** Who can read the note this box writes into, said before anything is sent (agent mail v2, change 10). */
  readers?: string;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const fieldFont = useFieldFont(pointerType.ui);
  const [words, setWords] = useState("");
  const [also, setAlso] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const cantSend = !canWrite || sending || words.trim() === "";
  const send = async () => {
    if (cantSend) return;
    setSending(true);
    setProblem(null);
    const failed = await onSend(words, also).catch(() => "That didn't send. Try again in a moment.");
    setSending(false);
    if (failed !== null) return setProblem(failed);
    setWords("");
    setAlso(false);
  };
  return (
    <View style={styles.box}>
      <View style={styles.field}>
        <TextInput
          value={words}
          onChangeText={(next) => {
            setWords(next);
            setProblem(null);
          }}
          multiline
          editable={canWrite && !sending}
          accessibilityLabel={label}
          placeholder={canWrite ? placeholder : (closed ?? "You can read this mail but not write in it.")}
          placeholderTextColor={colors.muted}
          style={[styles.input, fieldFont, sending && styles.inputSending]}
          testID={`${testID}-input`}
        />
        <Pressable
          onPress={() => void send()}
          disabled={cantSend}
          accessibilityRole="button"
          accessibilityLabel={sending ? "Sending mail" : "Send mail"}
          accessibilityState={{ disabled: cantSend, busy: sending }}
          style={[styles.send, cantSend && !sending && styles.sendOff]}
          testID={`${testID}-send`}
        >
          {sending ? (
            <ActivityIndicator size="small" color={colors.ground} testID={`${testID}-sending`} />
          ) : (
            <AccessoryGlyph name="mail" size={18} color={colors.ground} />
          )}
        </Pressable>
      </View>
      {alsoToConversation === true ? (
        <Pressable onPress={() => setAlso(!also)} role="checkbox" aria-checked={also} style={styles.also} testID={`${testID}-also`}>
          <View
            style={[
              styles.tick,
              also && {
                backgroundColor: colors.accent,
                borderColor: colors.accent,
              },
            ]}
          />
          <Text variant="treeMeta" style={styles.muted}>
            Also send to the conversation
          </Text>
        </Pressable>
      ) : null}
      {readers !== undefined ? (
        <Text variant="treeMeta" style={[styles.muted, styles.readers]} numberOfLines={2} testID={`${testID}-readers`}>
          {readers}
        </Text>
      ) : null}
      {problem !== null ? (
        <Text variant="treeMeta" style={styles.problem} testID={`${testID}-problem`}>
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: {
      paddingHorizontal: space.x4,
      paddingTop: space.x2,
      paddingBottom: space.x3,
      gap: space.x1,
    },
    field: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: space.x2,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      backgroundColor: colors.cardSurface,
      paddingLeft: space.x3,
      paddingRight: space.x2,
      paddingVertical: space.x2,
    },
    input: {
      flex: 1,
      minHeight: 28,
      maxHeight: 160,
      paddingVertical: space.x1,
      color: colors.text,
    },
    // A square key with the mail mark (Dev, 2026-11-26: "replace the send icon with a mail icon").
    send: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.sm,
      backgroundColor: colors.accent,
    },
    sendOff: { opacity: 0.4 },
    inputSending: { color: colors.muted },
    also: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      paddingHorizontal: space.x1,
      paddingTop: space.x1,
    },
    tick: {
      width: 14,
      height: 14,
      borderRadius: 3,
      borderWidth: 1.5,
      borderColor: colors.muted,
    },
    muted: { color: colors.muted },
    readers: { paddingHorizontal: space.x1 },
    problem: { color: colors.warnText },
  });
