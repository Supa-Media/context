/**
 * Who holds an area, picked inside the panel: a search field and a short list under the row it changes, so nothing
 * covers the panel it edits (Sayo's pick A, 2026-12-08: the menu it replaces was one long list with no search, no
 * groups and no faces). The same list serves Owner and Delegate; what it says is `seatPickerRows.ts`.
 */

import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { OwnerFace } from "../Glyphs";
import { NOBODY, findInGroups, pickerGroups, type PickRow, type PickerInput } from "./seatPickerRows";

const FACE = 24;

export function SeatPicker({
  input,
  chosen,
  onChoose,
  onAddBot,
  onClose,
}: {
  input: PickerInput;
  chosen: string | null;
  /** The word picked, or null for nobody. */
  onChoose: (word: string | null) => void;
  /** Opens the add-a-bot form; absent where none can be added. */
  onAddBot?: () => void;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const [query, setQuery] = useState("");
  const [unfolded, setUnfolded] = useState(false);
  const groups = pickerGroups(input);
  const found = findInGroups(groups, query);
  const isChosen = (row: PickRow) => (chosen === null ? row.id === NOBODY : row.id.trim().toLowerCase() === chosen.trim().toLowerCase());
  const pick = (row: PickRow) => onChoose(row.id === NOBODY ? null : row.id);

  // Escape puts the list away and leaves the panel open: heard before the panel's own Escape, which skips a handled one.
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const what = input.which === "owner" ? "Find a person, bot or agent" : "Find a bot or agent";
  return (
    <View style={styles.box} testID="seat-picker">
      <TextField
        label={what}
        labelHidden
        size={phone ? "md" : "sm"}
        value={query}
        onChangeText={setQuery}
        placeholder={what}
        // A phone's keyboard would cover the list it is there to search, so it waits for a tap.
        autoFocus={!phone}
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={() => {
          const first = found[0]?.rows[0];
          if (query.trim() !== "" && first !== undefined) pick(first);
        }}
        leading={<Icon name="search" size={14} color={colors.muted} />}
        testID="seat-picker-find"
      />
      <View role="radiogroup" aria-label={input.which === "owner" ? "Owner" : "Delegate"} style={styles.groups}>
        {found.map((group) => (
          <View key={group.title}>
            {group.title === "" ? null : <Text variant="eyebrow" style={styles.head}>{group.title}</Text>}
            {group.folded === true && !unfolded && query.trim() === "" && !group.rows.some(isChosen) ? (
              <TextLink label={`Show ${group.rows.length} other ${group.rows.length === 1 ? "agent" : "agents"}`} onPress={() => setUnfolded(true)} style={phone ? styles.linkPhone : undefined} testID="seat-picker-more" />
            ) : (
              group.rows.map((row) => (
                <Pressable
                  key={row.id}
                  role="radio"
                  aria-checked={isChosen(row)}
                  accessibilityLabel={`${row.name}. ${row.role}`}
                  onPress={() => pick(row)}
                  style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [styles.row, phone && styles.rowPhone, hovered && styles.hover, pressed && styles.pressed]}
                  testID={`seat-pick-${row.id}`}
                >
                  {row.face === null ? (
                    <View style={styles.noFace}>
                      <Icon name="close" size={11} color={colors.muted} />
                    </View>
                  ) : (
                    <OwnerFace face={row.face} size={FACE} />
                  )}
                  <View style={styles.words}>
                    <Text variant="tree" numberOfLines={1}>{row.name}</Text>
                    <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>{row.role}</Text>
                  </View>
                  {isChosen(row) ? <Icon name="check" size={14} color={colors.accent} /> : null}
                </Pressable>
              ))
            )}
          </View>
        ))}
        {found.length === 0 ? <Text variant="treeMeta" style={styles.muted}>{input.which === "owner" ? "No person, bot or agent by that name." : "No bot or agent by that name."}</Text> : null}
      </View>
      <View style={styles.foot}>
        <TextLink label="Done" onPress={onClose} style={phone ? styles.linkPhone : undefined} testID="seat-picker-done" />
        {onAddBot === undefined ? null : <TextLink label="Add a bot" onPress={onAddBot} style={phone ? styles.linkPhone : undefined} testID="seat-picker-add-bot" />}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x2, padding: space.x2, borderWidth: 1, borderColor: colors.line, borderRadius: radii.md },
    groups: { gap: space.x2 },
    head: { marginBottom: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 36, paddingHorizontal: space.x1, marginHorizontal: -space.x1, borderRadius: radii.sm },
    rowPhone: { minHeight: 48 },
    hover: { backgroundColor: colors.chipFill },
    pressed: { opacity: 0.82 },
    noFace: { width: FACE, height: FACE, alignItems: "center", justifyContent: "center" },
    words: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    muted: { color: colors.muted },
    // The links' own padding is the space above and below them.
    foot: { flexDirection: "row", alignItems: "center", gap: space.x4, marginVertical: -space.x1 },
    // 44 tall with the words' own line, for a finger.
    linkPhone: { paddingVertical: space.x3 },
  });
