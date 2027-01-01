/** Start the list on a first visit, or add another area from the home page. */
import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View, type TextInput } from "react-native";
import { BackButton, Button, layout, pointerType, space, Text, TextField, touchType, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { NewAreaProps } from "./contract";
import { AreaBar, AreaTitle, useLanding, useSave } from "./parts";

export function NewArea({ areas, compact, draw, first, onMake, onClose }: NewAreaProps) {
  const styles = useThemedStyles(makeStyles);
  const [name, setName] = useState("");
  const [good, setGood] = useState("");
  const [added, setAdded] = useState(false);
  const { save, saving, problem } = useSave();
  const landing = useLanding("new area");
  const nameField = useRef<TextInput>(null);
  const goodField = useRef<TextInput>(null);
  const again = useRef(false);
  useEffect(() => {
    if (saving || !again.current) return;
    again.current = false;
    nameField.current?.focus();
  }, [saving]);
  const hasArea = added || areas.length > 0;
  const canFinish = !!name.trim() || (hasArea && !good.trim());
  const size = compact ? "lg" : "md";

  async function make(another: boolean) {
    if (saving) return;
    if (!name.trim()) {
      if (!another && canFinish) onClose();
      return;
    }
    again.current = true;
    if (!(await save(() => onMake(name.trim(), good.trim())))) return;
    if (!another) {
      onClose();
      return;
    }
    setAdded(true);
    setName("");
    setGood("");
  }

  return (
    <View {...landing} style={styles.page} testID="new-area">
      <AreaBar compact={compact}>
        <BackButton to={first ? "Notes" : "Areas"} onPress={onClose} touch={compact} disabled={saving} testID="new-area-back" />
      </AreaBar>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={compact ? styles.phone : styles.desktop}>
        <View style={styles.column}>
          <View style={styles.intro}>
            <AreaTitle compact={compact}>{first ? "What do you look after?" : "Add an area"}</AreaTitle>
            {first ? (
              <Text style={[styles.explanation, compact && styles.large]}>
                The things that never finish, like health, money or a team. Once a week we’ll ask how each one is going.
              </Text>
            ) : null}
          </View>
          {first && areas.length > 0 ? (
            <View style={styles.list}>
              {areas.map((area) => (
                <View key={area.folder} style={styles.area} testID={`new-area-made-${area.folder}`}>
                  <draw.Ring state="quiet" part={0} size={space.x6} seed={area.folder} />
                  <View style={styles.words}>
                    <Text style={[styles.name, compact && styles.large]}>{area.name}</Text>
                    {area.good ? <Text style={styles.good}>{area.good}</Text> : null}
                  </View>
                </View>
              ))}
            </View>
          ) : null}
          <View style={styles.fields}>
            <TextField testID="new-area-name" label={added || (first && hasArea) ? "Another area" : "Area name"} size="lg"
              value={name} onChangeText={setName} ref={nameField} blurOnSubmit={false}
              onSubmitEditing={() => goodField.current?.focus()} editable={!saving} />
            <TextField testID="new-area-good" label="What does good look like?" optional placeholder="Good means…" size="lg"
              value={good} onChangeText={setGood} ref={goodField} blurOnSubmit={false}
              onSubmitEditing={() => void make(false)} editable={!saving} />
            {problem ? <Text role="alert" variant="error">{problem}</Text> : null}
            <View style={styles.actions}>
              <Button testID="new-area-done" label="Done" kind="primary" size={size}
                disabled={saving || !canFinish} onPress={() => void make(false)} />
              <Button testID="new-area-another" label="Add another" kind="quiet" size={size}
                disabled={saving || !name.trim()} onPress={() => void make(true)} />
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  page: { flex: 1, minWidth: 0, backgroundColor: colors.noteSheet },
  desktop: { padding: layout.notePadX, paddingTop: layout.minTouchTarget * 2 },
  phone: { padding: space.x4, paddingTop: space.x6, paddingBottom: space.x8 },
  column: { width: "100%", maxWidth: layout.noteColumn - space.x5 * 2, alignSelf: "center", gap: space.x8 },
  intro: { gap: space.x2 },
  explanation: { fontSize: pointerType.lede, lineHeight: space.x6, color: colors.muted },
  large: { fontSize: touchType.body },
  list: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  area: { flexDirection: "row", alignItems: "center", gap: space.x4, minHeight: 2 * space.x8,
    paddingVertical: space.x2, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  words: { flex: 1, minWidth: 0 },
  name: { fontSize: pointerType.lede, lineHeight: space.x6, fontWeight: "600" },
  good: { color: colors.muted, fontSize: pointerType.ui, lineHeight: space.x5 },
  fields: { gap: space.x4 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, marginTop: space.x2 },
});
