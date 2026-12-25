/**
 * A column's menu, opened by pressing its name: rename, its type, wrap its
 * text (text, link and multi-select), sort, insert either side, hide for this
 * session, delete. A phone, which has no edge to drag, also sets the width
 * here: − and + by 40, and Fit. Wrap and width are written into the header, so
 * everyone who opens the sheet sees the same. A read-only sheet keeps only
 * sort and hide, since those change the view and not the file.
 *
 * The menu holds no data of its own. Each choice calls the grid, which applies
 * it to the file and closes the menu.
 */

import { useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import type { IconName } from "../../../design/components/icons/names";
import { TextField } from "../../../design/components/Input";
import { PADDING_X, TIGHT_ROW_HEIGHT } from "../../../design/components/menuGeometry";
import { Row } from "../../../design/components/MenuRow";
import { SwipeChoice } from "../../../design/components/sketch/SwipeChoice";
import { Switch } from "../../../design/components/Switch";
import { densityFor } from "../../../app/frame";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { Popover, type Anchor } from "../../../design/components/Popover";
import { canWrap, COLUMN_TYPE_ORDER, TYPE_LABEL, type ColumnType, type SheetColumn } from "./sheetModel";

/** How far one press of the phone's width − or + moves it. */
export const WIDTH_STEP = 40;

export interface ColumnMenuActions {
  onRename: (to: string) => void;
  onRetype: (type: ColumnType) => void;
  onWrap: (wrap: boolean) => void;
  /** A width in pixels, or "fit" for the longest value shown. */
  onWidth: (width: number | "fit") => void;
  onSort: (direction: "asc" | "desc") => void;
  onInsert: (side: "left" | "right") => void;
  onHide: () => void;
  onDelete: () => void;
}

export function ColumnMenu({
  column,
  readOnly,
  anchor,
  actions,
  onClose,
  width,
}: {
  column: SheetColumn;
  readOnly: boolean;
  /** The width the column draws at now, which the phone's stepper starts from. */
  width: number;
  anchor: Anchor | null;
  actions: ColumnMenuActions;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [name, setName] = useState(column.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [renamed, setRenamed] = useState(false);
  const windowWidth = useWindowDimensions().width;
  const phone = anchor === null || densityFor(windowWidth) === "compact";
  const wraps = column.wrap !== false;

  // Rename is kept to the field: it applies on Enter or when focus leaves, and never twice for the same name.
  const rename = () => {
    const next = name.trim();
    if (readOnly || renamed || next === "" || next === column.name) return;
    setRenamed(true);
    actions.onRename(next);
  };
  const run = (fn: () => void) => {
    fn();
    onClose();
  };

  const act = (id: string, label: string, onPress: () => void, more: { ruled?: boolean; danger?: boolean } = {}) => (
    <Row id={id} label={label} gutter touch={phone} height={TIGHT_ROW_HEIGHT} ruled={more.ruled ?? true} danger={more.danger ?? false} onActivate={onPress} />
  );

  return (
    <Popover name="Column menu" anchor={anchor} width={280} maxHeight={phone ? 680 : 560} onDismiss={onClose} testID="sheet-column-menu">
      <View style={styles.top}>
        <TextField
          label="Column name"
          size="md"
          value={name}
          onChangeText={(value) => {
            setName(value);
            setRenamed(false);
          }}
          onBlur={rename}
          onSubmitEditing={rename}
          editable={!readOnly}
          // On a phone the keyboard would cover the rest of the menu.
          autoFocus={!readOnly && !phone}
          testID="sheet-column-name"
        />
        {readOnly ? null : (
          <>
            <Text variant="eyebrow" style={styles.section}>
              Type
            </Text>
            <View style={styles.types} role="radiogroup" aria-label="Type">
              {COLUMN_TYPE_ORDER.map((type) => (
                <View key={type} style={styles.type}>
                  <SwipeChoice radio label={TYPE_LABEL[type]} on={type === column.type} onPress={() => run(() => actions.onRetype(type))} testID={`sheet-type-${type}`} />
                </View>
              ))}
            </View>
          </>
        )}
        {readOnly || !canWrap(column.type) ? null : (
          // Applies at once and leaves the menu open, so the switch shows what it did.
          <View style={styles.setting}>
            <Text style={styles.words}>Wrap text</Text>
            <Switch value={wraps} onValueChange={actions.onWrap} label="Wrap text" testID="sheet-wrap-text" style={styles.end} />
          </View>
        )}
        {readOnly || !phone ? null : (
          <View style={styles.setting}>
            <Text style={styles.words}>Width</Text>
            <Text style={styles.widthValue} testID="sheet-width-value">
              {width}
            </Text>
            <View style={styles.stepper}>
              <Step icon="minus" name="Narrower" onPress={() => actions.onWidth(width - WIDTH_STEP)} />
              <Step name="Fit to its values" onPress={() => actions.onWidth("fit")} />
              <Step icon="plus" name="Wider" onPress={() => actions.onWidth(width + WIDTH_STEP)} />
            </View>
          </View>
        )}
      </View>
      <View role="menu" aria-label={`Column ${column.name}`}>
        {act("sortUp", "Sort ascending", () => run(() => actions.onSort("asc")), { ruled: false })}
        {act("sortDown", "Sort descending", () => run(() => actions.onSort("desc")))}
        {readOnly ? null : (
          <>
            {act("insertLeft", "Insert column left", () => run(() => actions.onInsert("left")))}
            {act("insertRight", "Insert column right", () => run(() => actions.onInsert("right")))}
          </>
        )}
        {act("hide", "Hide column", () => run(actions.onHide))}
        {readOnly
          ? null
          : // Deleting drops every value in the column, so it takes a second press.
            act("delete", confirmDelete ? `Delete “${column.name}” and its values` : "Delete column", () => (confirmDelete ? run(actions.onDelete) : setConfirmDelete(true)), { danger: true })}
      </View>
    </Popover>
  );
}

/** One press of the phone's width: a small button of the kit. */
function Step({ icon, name, onPress }: { icon?: IconName; name: string; onPress: () => void }) {
  return icon === undefined ? (
    <Button kind="quiet" size="md" label="Fit" accessibilityLabel={name} onPress={onPress} testID="sheet-width-step" />
  ) : (
    <Button kind="icon" size="md" label={name} icon={({ size, color }) => <Icon name={icon} size={size} color={color} />} onPress={onPress} testID="sheet-width-step" />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    top: { gap: space.x1, paddingHorizontal: PADDING_X, paddingTop: space.x3 - 2, paddingBottom: space.x2 },
    section: { marginTop: space.x2 },
    // The words carry 6 of their own room for the highlighter; they still start under the field's edge.
    types: { flexDirection: "row", flexWrap: "wrap", marginLeft: -6 },
    type: { width: "50%", alignItems: "flex-start" },
    setting: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.x2 },
    words: { color: colors.text },
    end: { marginLeft: "auto", alignSelf: "center" },
    widthValue: { color: colors.muted, fontVariant: ["tabular-nums"] },
    stepper: { marginLeft: "auto", flexDirection: "row", gap: space.x2 },
  });
