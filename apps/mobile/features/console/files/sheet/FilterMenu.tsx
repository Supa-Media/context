/**
 * The "+ Filter" menu, in two steps: which column, then how it is compared
 * and to what. A select, multi-select or person offers the values the column already has;
 * a checkbox filters on ticked or not in one press, and so do "is empty" and
 * "is not empty", which compare with nothing; anything else takes a typed
 * value, which Enter or "Add filter" adds. The filter is session state and is
 * never written to the file.
 *
 * Pressing a filter's chip opens the same menu at step two, filled in with that
 * filter, to change it ("Update filter") or take it off ("Remove filter").
 */

import { useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { BackButton } from "../../../design/components/BackButton";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { TextField } from "../../../design/components/Input";
import { PADDING_X, TIGHT_ROW_HEIGHT } from "../../../design/components/menuGeometry";
import { PressRow } from "../../../design/components/PressRow";
import { SwipeChoice } from "../../../design/components/sketch/SwipeChoice";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { Popover, type Anchor } from "../../../design/components/Popover";
import {
  distinctValues,
  filterOpsFor,
  isChoice,
  opTakesValue,
  type FilterOp,
  type SheetColumn,
  type SheetData,
  type SheetFilter,
} from "./sheetModel";
import { TypeMark } from "./TypeMark";
import { densityFor } from "../../../app/frame";

export function FilterMenu({
  sheet,
  anchor,
  editing,
  onAdd,
  onRemove,
  onClose,
}: {
  sheet: SheetData;
  anchor: Anchor | null;
  /** The filter whose chip was pressed: the menu opens on it, and a choice replaces it. */
  editing?: SheetFilter;
  /** Add the filter, or put it in place of `editing`. */
  onAdd: (filter: SheetFilter) => void;
  /** Take `editing` off. */
  onRemove?: () => void;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [column, setColumn] = useState<SheetColumn | null>(
    () => (editing ? (sheet.columns.find((c) => c.name === editing.column) ?? null) : null),
  );
  const [op, setOp] = useState<FilterOp | null>(editing?.op ?? null);
  const [value, setValue] = useState(editing?.value ?? "");
  const verb = editing ? "Update filter" : "Add filter";
  // A phone's bottom sheet: bigger chips, field and buttons, for a thumb.
  const windowWidth = useWindowDimensions().width;
  const phone = anchor === null || densityFor(windowWidth) === "compact";

  const add = (filter: SheetFilter) => {
    onAdd(filter);
    onClose();
  };
  const back = () => {
    setColumn(null);
    setOp(null);
    setValue("");
  };

  let body;
  if (column === null) {
    body = (
      <>
        <Text variant="eyebrow" style={styles.heading}>
          Filter by
        </Text>
        {/* Each row opens that column's step, so it is a button and not a menu's act. */}
        {sheet.columns.map((c, index) => (
          <PressRow
            key={c.name}
            accessibilityLabel={c.name}
            onPress={() => {
              setColumn(c);
              setOp(filterOpsFor(c.type)[0]);
            }}
            style={[styles.row, phone && styles.rowPhone]}
          >
            <TypeMark type={c.type} />
            <View style={[styles.name, index > 0 && styles.ruled]}>
              <Text numberOfLines={1} style={styles.text}>
                {c.name}
              </Text>
            </View>
          </PressRow>
        ))}
      </>
    );
  } else {
    const current = column;
    const ops = filterOpsFor(current.type);
    const chosen = op ?? ops[0];
    body = (
      <>
        <View style={styles.step}>
          <BackButton to="columns" onPress={back} bare />
          <Text numberOfLines={1} style={styles.title}>
            {current.name}
          </Text>
        </View>
        <View style={styles.ops} role="radiogroup" aria-label="How to compare">
          {ops.map((o) => (
            <SwipeChoice
              key={o}
              radio
              label={o}
              on={o === chosen}
              onPress={() => {
                setOp(o);
                // Nothing to type: a checkbox's two operators, and "is empty" or "is not empty", are the whole filter.
                if (!opTakesValue(o)) add({ column: current.name, op: o, value: "" });
              }}
              testID="sheet-filter-op"
            />
          ))}
        </View>
        {!opTakesValue(chosen) && current.type !== "checkbox" ? (
          <Text variant="treeMeta" style={styles.note} testID="sheet-filter-note">
            {`Shows the rows whose ${current.name} ${chosen === "is empty" ? "is blank" : "has a value"}.`}
          </Text>
        ) : null}
        {!opTakesValue(chosen) ? null : isChoice(current.type) ? (
          <View>
            {distinctValues(sheet, current.name).map((v, index) => {
              const on = editing !== undefined && v === value;
              return (
                <PressRow
                  key={v}
                  selected={on}
                  selectedStyle={{}}
                  accessibilityLabel={v}
                  onPress={() => add({ column: current.name, op: chosen, value: v })}
                  style={[styles.row, phone && styles.rowPhone, index > 0 && styles.ruled]}
                >
                  <Text numberOfLines={1} style={styles.text}>
                    {v}
                  </Text>
                  {on ? <Icon name="check" size={16} style={styles.end} /> : null}
                </PressRow>
              );
            })}
          </View>
        ) : (
          <TextField
            label="Filter value"
            labelHidden
            size="md"
            autoFocus
            value={value}
            onChangeText={setValue}
            onSubmitEditing={() => {
              if (value.trim() !== "") add({ column: current.name, op: chosen, value: value.trim() });
            }}
            placeholder={current.type === "date" ? "YYYY-MM-DD" : "Value, then Enter"}
            containerStyle={styles.typed}
            testID="sheet-filter-value"
          />
        )}
        {editing === undefined && (!opTakesValue(chosen) || isChoice(current.type)) ? null : (
          <View style={styles.foot}>
            {editing === undefined ? null : (
              <Button
                kind="quiet"
                size={phone ? "lg" : "sm"}
                label="Remove filter"
                onPress={() => {
                  onRemove?.();
                  onClose();
                }}
                testID="sheet-filter-remove"
              />
            )}
            {!opTakesValue(chosen) || isChoice(current.type) ? null : (
              <Button
                kind="primary"
                size={phone ? "lg" : "sm"}
                label={verb}
                disabled={value.trim() === ""}
                onPress={() => add({ column: current.name, op: chosen, value: value.trim() })}
                testID="sheet-filter-submit"
              />
            )}
          </View>
        )}
      </>
    );
  }

  return (
    <Popover name="Filter" anchor={anchor} width={phone ? 340 : 264} maxHeight={380} onDismiss={onClose} testID="sheet-filter-menu">
      <View style={styles.body}>{body}</View>
    </Popover>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    body: { paddingHorizontal: PADDING_X, paddingVertical: space.x2 },
    note: { color: colors.muted, paddingBottom: space.x1 },
    heading: { paddingBottom: space.x1 },
    row: { height: TIGHT_ROW_HEIGHT, flexDirection: "row", alignItems: "center", gap: space.x3 },
    rowPhone: { height: 48 },
    name: { flex: 1, alignSelf: "stretch", justifyContent: "center" },
    ruled: { borderTopWidth: 1, borderColor: colors.line },
    text: { color: colors.text, flexShrink: 1 },
    end: { marginLeft: "auto" },
    title: { color: colors.text, fontWeight: "600", flexShrink: 1 },
    // The back arrow carries its own tap room, so it is pulled out to the menu's edge.
    step: { flexDirection: "row", alignItems: "center", gap: space.x1, marginLeft: -10, marginBottom: space.x1 },
    // The words carry 6 of their own room for the highlighter; they still start under the title's edge.
    ops: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x2, marginLeft: -6, paddingBottom: space.x1 },
    typed: { paddingTop: space.x1 },
    foot: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space.x2, paddingTop: space.x3 },
  });
