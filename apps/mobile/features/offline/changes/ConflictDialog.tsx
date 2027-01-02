import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../app/frame";
import { Button } from "../../design/components/Button";
import { Dialog, DialogActions } from "../../design/components/Dialog";
import { Text } from "../../design/components/Text";
import { useColors } from "../../design/theme";
import { layout, leading, space, typeFor } from "../../design/tokens";
import { questionOf, type Answer, type Say } from "./conflicts";
import type { FieldValue, PropertyChange } from "./propertyChanges";

interface Props {
  change: PropertyChange;
  title: string;
  say: Say;
  mark?(key: string, value: FieldValue, type: { fontSize: number; lineHeight: number }): ReactNode;
  onAnswer(which: Answer): Promise<boolean>;
  onClose(): void;
}

export function ConflictDialog(props: Props) {
  // Each drawn question owns its pending press. A late reply cannot close its successor.
  return <Question key={JSON.stringify(props.change)} {...props} />;
}

function Question({ change, title, say, mark, onAnswer, onClose }: Props) {
  const words = useId();
  const colors = useColors();
  const density = densityFor(useWindowDimensions().width);
  const fontSize = typeFor(density).ui;
  const type = { fontSize, lineHeight: leading(fontSize, 1.45) };
  const saving = useRef(false);
  const closed = useRef(false);
  useLayoutEffect(() => {
    closed.current = false;
    return () => { closed.current = true; };
  }, []);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (change.theirs === undefined || change.refused !== undefined) return null;
  const question = questionOf(change, title, say);

  function close() {
    if (closed.current) return;
    closed.current = true;
    onClose();
  }

  async function answer(which: Answer) {
    if (closed.current || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      // A false answer means the question has already changed. Close either way.
      await onAnswer(which);
    } catch {
      saving.current = false;
      setBusy(false);
      setFailed(true);
      return;
    }
    close();
  }

  function row(label: string, value: FieldValue, name: string) {
    const minHeight = density === "compact" ? layout.touchRow : layout.explorerRow;
    return (
      <View style={[styles.row, { minHeight, borderColor: colors.line }]} accessible accessibilityLabel={`${label} ${name}`}>
        <Text style={[styles.label, type, { color: colors.muted }]}>{label}</Text>
        <View style={styles.value}>
          {mark?.(change.key, value, type) ?? <Text style={type}>{name}</Text>}
        </View>
      </View>
    );
  }

  return (
    <Dialog title={question.title} closable describedBy={words} onClose={close}>
      <ScrollView style={styles.scroll}>
        <View id={words}>
          <Text style={[type, { color: colors.muted }]}>{question.text}</Text>
          <View style={[styles.values, { borderColor: colors.line }]}>
            {row("You picked", change.value, question.yours)}
            {row("It now says", change.theirs, question.theirs)}
          </View>
        </View>
        {failed && <Text role="alert" style={[type, { color: colors.crit, marginTop: space.x3 }]}>That change could not be saved. Try again.</Text>}
      </ScrollView>
      <DialogActions>
        <Button kind="quiet" label={question.keep} onPress={() => answer("theirs")} disabled={busy} wrap />
        <Button kind="primary" label={question.use} onPress={() => answer("mine")} disabled={busy} wrap />
      </DialogActions>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  scroll: { flexShrink: 1, flexGrow: 0 },
  values: { marginTop: 14, borderTopWidth: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: space.x3, borderBottomWidth: 1 },
  label: { width: 112, maxWidth: "40%" },
  value: { flex: 1, minWidth: 0 },
});
