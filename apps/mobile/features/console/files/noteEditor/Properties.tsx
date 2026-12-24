import { useEffect, useState } from "react";
import { View } from "react-native";
import { PressRow } from "../../../design/components/Button";
import { Text } from "../../../design/components/Text";
import { radii } from "../../../design/tokens";
import { useThemedStyles } from "../../../design/theme";
import type { Property } from "../frontmatter";
import type { PropertyRow } from "./propertyEdit";
import { AddProperty, EditableProperty, propertyName, type SetProperty, spoken } from "./PropertyFields";
import { makeStyles } from "./styles";
import { STARTER_KEY } from "./starterLine";

/**
 * Every property of the note as rows, in place of its details line
 * (`chips/PropertyChips.tsx`): a name, its value, a hairline above the first
 * and below the last (UI guide 12, "Details").
 *
 * A captured note opens with a dozen lines of YAML (`captured:`, `source:`,
 * `trust:`), which is why the line above says a count and this opens on a
 * press rather than being the first screen.
 *
 * ## It edits in place, one line at a time
 *
 * Values change through `setNoteProperty`, the write a folder list already
 * uses for a status: it changes that key's one line, leaves every other byte
 * alone, and refuses when what it wrote would not read back as the value
 * given. `propertyEdit.ts` decides which rows it may touch: a nested map's
 * child or a list is still shown and still read-only, because the rows cannot
 * draw it faithfully enough to edit. The change goes through the editor's own
 * `onChange`, so it saves, merges and undoes like typing.
 */
export function Properties({
  rows,
  touch,
  addAsked,
  onSet,
  onClose,
}: {
  rows: PropertyRow[];
  /** A phone, whose rows are a thumb's height. */
  touch: boolean;
  /** Each new number opens the last row as a field. `0` is never asked. */
  addAsked: number;
  /** Changes one property, or `undefined` for a reader without edit access. */
  onSet?: SetProperty;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [addAsked]);
  return (
    <View style={styles.propertyRows} testID="note-properties-open">
      {rows.map((row, index) =>
        onSet !== undefined && isEditable(row) ? (
          <EditableProperty key={`${row.key}-${index}`} row={row} touch={touch} onSet={onSet} onError={setProblem} />
        ) : (
          <View key={`${row.key}-${index}`} style={[styles.property, touch && styles.propertyTouch]}>
            <Text style={styles.propertyKey} numberOfLines={1}>
              {propertyName(row.key)}
            </Text>
            <Text style={styles.propertyValue}>{spoken(row.value)}</Text>
          </View>
        ),
      )}
      <View style={styles.propertyFoot}>
        {/* Absent, not inert, for somebody who can only read. */}
        {onSet === undefined ? null : (
          <AddProperty key={addAsked} startAdding={addAsked > 0} touch={touch} onSet={onSet} onError={setProblem} />
        )}
        <PressRow
          onPress={onClose}
          accessibilityLabel="Show fewer details"
          style={[styles.property, styles.propertyLess, touch && styles.propertyTouch]}
          radius={radii.sm}
          testID="note-properties-close"
        >
          <Text style={styles.propertyAddLabel}>Show less</Text>
        </PressRow>
      </View>
      {problem === null ? null : (
        <Text variant="meta" style={styles.propertyError} role="alert" testID="note-properties-problem">
          {problem}
        </Text>
      )}
    </View>
  );
}

function isEditable(row: Property): row is PropertyRow {
  return (row as PropertyRow).editable === true;
}

/**
 * The frontmatter's rows, less any `visibility:` line and the `starter:` mark
 * (drawn as its own plain line instead, see `starterLine.ts`).
 *
 * A `visibility:` line inside a note decides nothing: the Share dialog is
 * where that is read and changed. Shown here it reads as a setting, and a
 * stale `visibility: private` on a note the whole team can read is a false
 * claim about who can see somebody's writing. So the rows leave it out; the
 * line itself stays in the file, untouched.
 *
 * Exported for its test.
 */
export function withoutVisibility<Row extends Property>(rows: Row[]): Row[] {
  return rows.filter((row) => row.key !== "visibility" && row.key !== STARTER_KEY);
}
