/** The reason a close needs, and the button that closes. Enter closes; Escape puts it away. */

import { useRef, useState } from "react";
import { StyleSheet, View, type TextInput } from "react-native";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useMailLook } from "./look";

const LONGEST = 200;

export function WhyBox({ words, onWords, label, hint, action, onClose, onNotNow, problem: first = null }: {
  words: string;
  onWords: (words: string) => void;
  label: string;
  /** Who reads it. */
  hint: string;
  action: string;
  /** Closes; answers why not, in words, or null. */
  onClose: (words: string) => Promise<string | null>;
  onNotNow: () => void;
  /** Why it did not close the last time, where this was put away meanwhile. */
  problem?: string | null;
}) {
  const look = useMailLook();
  const [problem, setProblem] = useState<string | null>(first);
  const [sending, setSending] = useState(false);
  const field = useRef<TextInput>(null);
  /** Said under the box, which keeps the cursor so the next key lands in it. */
  const stay = (why: string) => {
    setProblem(why);
    setTimeout(() => field.current?.focus(), 0);
  };
  const close = async () => {
    if (sending) return;
    if (words.trim() === "") return stay("Say why in a few words.");
    setSending(true);
    setProblem(null);
    const said = await onClose(words.trim());
    setSending(false);
    if (said !== null) stay(said);
  };
  return (
    <>
      <TextField
        ref={field}
        size="md"
        label={label}
        hint={hint}
        error={problem ?? undefined}
        autoFocus
        value={words}
        maxLength={LONGEST}
        editable={!sending}
        returnKeyType="done"
        // The browser's field lets go of the keyboard after Enter unless told not to, and an empty reason stays to be written.
        blurOnSubmit={false}
        onChangeText={(next) => {
          setProblem(null);
          onWords(next);
        }}
        onKeyPress={(event) => {
          if (event.nativeEvent.key !== "Escape") return;
          event.preventDefault();
          onNotNow();
        }}
        onSubmitEditing={() => void close()}
        testID="agent-mail-ask-why"
      />
      <View style={styles.row}>
        <Button kind="primary" size={look.compact ? "lg" : "md"} label={sending ? "Sending" : action} disabled={sending} onPress={() => void close()} testID="agent-mail-ask-close" />
        <TextLink label="Not now" onPress={onNotNow} testID="agent-mail-ask-not-now" />
      </View>
    </>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: "row", alignItems: "center", gap: space.x4 } });
