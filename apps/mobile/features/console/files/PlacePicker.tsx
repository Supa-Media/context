import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Button } from "../../design/components/Button";
import { DialogActions, useInDialog } from "../../design/components/Dialog";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { fonts, radii, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { useFieldEdge } from "../../design/fieldEdge";
import { useFieldFont } from "../../design/fieldFont";
import { openTo, pickerRows, placeName } from "./folderPickerModel";

/**
 * The place picker of the phone Home artboards (approved by the owner on
 * 2026-09-30): the workspace by name at the top, its folders as a tree opened
 * a level at a time, and "Find a folder" for a workspace too big to walk.
 *
 * Two boards draw it and both use this one: New folder's "Put it in" (05b),
 * and Move (12), where the folder the thing is in now is marked "Here now" and
 * is not somewhere it can be moved to.
 */
export function PlacePicker({
  folders,
  rootLabel,
  initial,
  here = null,
  backLabel = "Back",
  onBack,
  confirmLabel,
  onPick,
  top = true,
  unexplored,
  loading,
  onOpen,
}: {
  folders: readonly string[];
  rootLabel: string;
  /** The place picked when the picker opens. */
  initial: string;
  /** Where the thing is now: marked, and refused as a pick. `null` when there is no one place. */
  here?: string | null;
  backLabel?: string;
  onBack: () => void;
  /** The confirm button's words for a place, given its name. */
  confirmLabel: (name: string) => string;
  onPick: (folder: string) => void;
  /** Offer the top of the workspace. Off where nothing may be put there (`NewNoteWhere`). */
  top?: boolean;
  /** Folders not read yet, for a picker fed a level at a time — see `pickerRows`. */
  unexplored?: ReadonlySet<string>;
  /** Folders being read right now. */
  loading?: ReadonlySet<string>;
  /** Called as a folder is opened, so its own folders can be read. */
  onOpen?: (folder: string) => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const fieldFont = useFieldFont();
  const { edge, marks } = useFieldEdge();
  // In a dialog, a Cancel is the quiet half of the action row, as in every
  // other dialog and sheet, not a link above the search. A Back is a step
  // within the dialog, so it stays where it is.
  const cancelInRow = useInDialog() && backLabel !== "Back";
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(() => openTo(initial));
  const [picked, setPicked] = useState(initial);
  const rows = useMemo(
    () => pickerRows({ folders, open, query, rootLabel, top, unexplored, loading }),
    [folders, open, query, rootLabel, top, unexplored, loading],
  );
  const toggle = (folder: string) => {
    if (!open.has(folder)) onOpen?.(folder);
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  };

  return (
    <>
      {cancelInRow ? null : (
        <Pressable accessibilityRole="button" accessibilityLabel={backLabel} onPress={onBack} style={styles.back}>
          {backLabel === "Back" ? <Icon name="chevronLeft" size={18} /> : null}
          <Text style={styles.backLabel}>{backLabel}</Text>
        </Pressable>
      )}
      <View style={[styles.find, edge]}>
        <Icon name="search" size={16} />
        <TextInput
          {...marks}
          value={query}
          onChangeText={setQuery}
          style={[styles.input, fieldFont]}
          placeholder="Find a folder"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Find a folder"
        />
      </View>
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {rows.length === 0 ? (
          <Text variant="meta" style={styles.none}>
            No folder is called that.
          </Text>
        ) : null}
        {rows.map((row) => {
          const on = row.path === picked;
          const sub = row.path === here ? "Here now" : row.sub;
          return (
            <View key={row.path || "/"} style={[styles.row, on && styles.rowOn]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={on ? `${row.label}, picked` : row.label}
                accessibilityState={{ selected: on }}
                aria-pressed={on}
                onPress={() => setPicked(row.path)}
                style={[styles.rowPick, { paddingLeft: space.x3 + row.depth * 20 }]}
                testID="place-row"
              >
                <Icon name="folder" size={20} />
                <View style={styles.rowText}>
                  <Text style={[styles.rowLabel, on && styles.rowLabelOn]} numberOfLines={1}>
                    {row.label}
                  </Text>
                  {sub === undefined ? null : (
                    <Text variant="meta" numberOfLines={1}>
                      {sub}
                    </Text>
                  )}
                </View>
                {on ? <Icon name="check" size={18} /> : null}
              </Pressable>
              {row.opens ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${row.open ? "Close" : "Open"} ${row.label}`}
                  onPress={() => toggle(row.path)}
                  style={styles.opener}
                >
                  <Icon name={row.open ? "chevronDown" : "chevronRight"} size={16} />
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      {cancelInRow ? (
        <DialogActions>
          <Button label={backLabel} variant="dialog" onPress={onBack} testID="place-cancel" />
          <Button
            label={confirmLabel(placeName(picked, rootLabel))}
            variant="dialogPrimary"
            disabled={picked === here}
            onPress={() => onPick(picked)}
            testID="place-confirm"
          />
        </DialogActions>
      ) : (
        <Button
          label={confirmLabel(placeName(picked, rootLabel))}
          variant="dialogPrimary"
          disabled={picked === here}
          onPress={() => onPick(picked)}
          testID="place-confirm"
          style={styles.confirm}
        />
      )}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    back: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44, alignSelf: "flex-start" },
    backLabel: { fontFamily: fonts.body, fontSize: touchType.ui, color: colors.noteLink },
    find: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      paddingHorizontal: space.x3 - 1,
      minHeight: 44,
      // Clear until the field has the caret, so nothing moves when it does.
      borderWidth: 1,
      borderColor: "transparent",
      borderRadius: radii.lg,
      backgroundColor: colors.well,
    },
    input: {
      flex: 1,
      fontFamily: fonts.body,
      fontSize: touchType.ui,
      color: colors.text,
      paddingVertical: 10,
      // The box round it takes the accent edge (`useFieldEdge`), not the browser's outline.
      outlineWidth: 0,
      // Safari draws its focus ring whatever the width; only `none` stops it.
      outlineStyle: "none" as never,
    },
    list: {
      maxHeight: 380,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.lg,
      backgroundColor: colors.well,
    },
    none: { padding: space.x4 },
    // Across the sheet, as boards 05b and 12 draw it.
    confirm: { alignSelf: "stretch" },
    row: { flexDirection: "row", alignItems: "center", minHeight: 52 },
    rowOn: { backgroundColor: colors.accentDim },
    rowPick: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x2, paddingRight: space.x3 },
    rowText: { flex: 1, gap: 2 },
    rowLabel: { fontFamily: fonts.body, fontSize: touchType.ui, color: colors.text },
    rowLabelOn: { color: colors.accentText, fontWeight: "600" },
    opener: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      borderLeftWidth: 1,
      borderLeftColor: colors.line,
    },
  });
