/**
 * A multi-select cell being edited on a phone: the sheet from the bottom that
 * every sheet menu uses there. The column's name and "Netflix · 3 chosen" head
 * it, with Done at the top right so the keyboard never covers it; a field
 * finds or creates an option; and every option is a row with a ✓ when chosen,
 * toggled by a tap, in the column's order so nothing jumps. Closing it any way
 * saves, as Done does.
 */

import { Icon } from "../../../design/components/Icon";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { Popover } from "../../../design/components/Popover";
import { addOption, chosenOf, draftOf, optionFor, sheetList, toggleOption } from "./multiSelect";
import { OptionChip, type MultiSelectEditorProps } from "./multiSelectParts";

export function MultiSelectSheet({
  label,
  rowLabel,
  draft,
  options,
  onDraft,
  onFinish,
}: Omit<MultiSelectEditorProps, "anchor"> & { rowLabel: string }) {
  const styles = useThemedStyles(makeStyles);
  const [typed, setTyped] = useState("");
  const chosen = chosenOf(draft);
  const list = sheetList(options, chosen, typed);
  const set = (next: string[]) => onDraft(draftOf(next));
  const done = () => {
    if (typed.trim() !== "") set(addOption(chosen, optionFor(options, typed)));
    onFinish("save");
  };
  const count = `${chosen.length} chosen`;

  return (
    <Popover name={label} anchor={null} width={320} maxHeight={560} onDismiss={done} testID="sheet-multiselect-sheet">
      <View style={styles.head}>
        <View style={styles.titles}>
          <Text variant="body" numberOfLines={1} style={styles.title}>
            {label}
          </Text>
          <Text variant="meta" numberOfLines={1} style={styles.muted}>
            {rowLabel === "" ? count : `${rowLabel} · ${count}`}
          </Text>
        </View>
        <Button label="Done" kind="primary" size="md" style={{ alignSelf: "center" }} onPress={done} testID="sheet-multiselect-done" />
      </View>
      <TextField
        label={`Find or create a ${label} option`}
        labelHidden
        value={typed}
        onChangeText={(value) => setTyped(value.replace(/,/g, " "))}
        onSubmitEditing={() => {
          if (typed.trim() === "") return;
          set(addOption(chosen, optionFor(options, typed)));
          setTyped("");
        }}
        placeholder="Find or create an option"
        autoCapitalize="none"
        autoCorrect={false}
        containerStyle={styles.field}
        testID="sheet-cell-editor"
      />
      <View>
        {list.rows.map((word, i) => {
          const on = chosen.some((c) => c.toLowerCase() === word.toLowerCase());
          return (
            <Pressable
              key={word}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              aria-checked={on}
              onPress={() => set(toggleOption(chosen, word))}
              style={[styles.row, i > 0 && styles.rule]}
              testID="sheet-option-row"
            >
              <OptionChip word={word} options={options} size={15} centered />
              {on ? <Icon name="check" size={20} style={styles.check} /> : null}
            </Pressable>
          );
        })}
        {list.create === null ? null : (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              set(addOption(chosen, list.create as string));
              setTyped("");
            }}
            style={[styles.row, list.rows.length > 0 && styles.rule]}
            testID="sheet-option-create"
          >
            <Text variant="body" style={styles.muted}>
              Create
            </Text>
            <OptionChip word={list.create} options={options} size={15} centered />
          </Pressable>
        )}
      </View>
    </Popover>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, marginBottom: space.x3 },
    titles: { flex: 1, gap: 2 },
    title: { color: colors.text, fontWeight: "600" },
    muted: { color: colors.muted },
    field: { marginBottom: space.x1 },
    row: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: space.x2 },
    rule: { borderTopWidth: 1, borderColor: colors.line },
    check: { marginLeft: "auto" },
  });
