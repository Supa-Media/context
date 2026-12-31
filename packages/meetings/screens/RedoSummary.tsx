/** "Redo summary" over a meeting's note, and the box that asks what should change. Whoever writes the summary changes the note, never this. */
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Busy, Button, Popover, space, Text, TextField, useThemedStyles, type Anchor, type Colors } from "@context/sdk/screens";
import { MAX_INSTRUCTION_CHARS } from "../src/summary.js";

/** Each fills the field, and the person can still change it. */
const QUICK = [
  { label: "Shorter", words: "Make it shorter." },
  { label: "More detail", words: "Give more detail." },
  { label: "Just action items", words: "Only list the action items." },
  { label: "Add dates", words: "Add the dates that were mentioned." },
];
const WIDTH = 300;

export function RedoSummary({ writing, message, onRedo }: { writing: boolean; /** One short line about the last time it was asked for. */ message: string | null; onRedo: (instruction: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const place = useRef<View>(null);
  /** Where the box opens from, while it is open. */
  const [from, setFrom] = useState<Anchor | null>(null);
  const [instruction, setInstruction] = useState("");
  const ask = () => place.current?.measureInWindow((x, y, width, height) => setFrom({ x: x + width - WIDTH, y, width: WIDTH, height }));
  const close = () => setFrom(null);
  const redo = () => {
    onRedo(instruction);
    setInstruction("");
    close();
  };
  return (
    <View style={styles.line}>
      <View ref={place}>
        <Button kind="quiet" size="sm" label={writing ? "Writing summary…" : "Redo summary"} disabled={writing} {...(writing ? { leading: <Busy /> } : {})} hasPopup="dialog" expanded={from !== null} onPress={ask} testID="browse-redo" />
      </View>
      {message === null ? null : <Text variant="treeMeta" style={styles.message} role="status">{message}</Text>}
      {from !== null ? (
        <Popover name="Redo summary" anchor={from} width={WIDTH} onDismiss={close} testID="browse-redo-panel">
          <View style={styles.box}>
            <TextField label="What should change" labelHidden size="md" autoFocus value={instruction} onChangeText={setInstruction} onSubmitEditing={redo} placeholder="What should change? (optional)" maxLength={MAX_INSTRUCTION_CHARS} autoCorrect={false} testID="browse-redo-instruction" />
            <View style={styles.quick}>
              {QUICK.map(({ label, words }) => <Button key={label} kind="quiet" size="sm" label={label} onPress={() => setInstruction(words)} />)}
            </View>
            <Text variant="treeMeta" style={styles.quiet}>Redoing replaces the summary, including any changes made to it.</Text>
            <View style={styles.answers}>
              <Button kind="quiet" label="Cancel" onPress={close} testID="browse-redo-cancel" />
              <Button kind="primary" label="Redo summary" onPress={redo} testID="browse-redo-go" />
            </View>
          </View>
        </Popover>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    line: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    message: { color: colors.muted, maxWidth: 360 },
    box: { padding: space.x2, gap: space.x2 },
    quick: { flexDirection: "row", flexWrap: "wrap", gap: space.x1 },
    quiet: { color: colors.muted },
    answers: { flexDirection: "row", justifyContent: "flex-end", gap: space.x2 },
  });
