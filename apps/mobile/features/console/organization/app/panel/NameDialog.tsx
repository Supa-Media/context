import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Dialog, DialogActions } from "../../../../design/components/Dialog";
import { TextField } from "../../../../design/components/Input";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { layout, radii, space } from "../../../../design/tokens";
import { useOrg } from "../orgUi";
import { useDialogEscape } from "./useDialogEscape";

const SHOWN = 5;

/** One name to write: a new one for a position or an area, a metric's short name, or a metric to add. `from` are names already there to pick instead. */
export function NameDialog({ title, was, does, problem, maxLength, empty = false, from = [], onDone, onClose }: {
  title: string;
  was: string;
  /** The button's word: "Rename". */
  does: string;
  /** Why a name can't be used, or null. */
  problem: (name: string) => string | null;
  maxLength?: number;
  /** It may be left empty: a short name falls back to the whole one. */
  empty?: boolean;
  from?: readonly string[];
  onDone: (name: string) => void;
  onClose: () => void;
}) {
  const { compact } = useOrg();
  const styles = useThemedStyles(makeStyles);
  const [name, setName] = useState(was);
  const [wrong, setWrong] = useState<string | null>(null);
  const shut = useDialogEscape(() => false, onClose);
  const said = name.trim();
  const ready = said !== was.trim() && (empty || said !== "");
  const done = (picked = said) => {
    if (picked === said && !ready) return;
    const why = picked === "" && empty ? null : problem(picked);
    if (why !== null) return setWrong(why);
    onClose();
    onDone(picked);
  };
  const offered = from.filter((each) => each.toLowerCase().includes(said.toLowerCase()) && each !== said).slice(0, SHOWN);
  return (
    <Dialog title={title} onClose={shut} testID="org-name-dialog">
      <TextField
        label="Name"
        size="md"
        value={name}
        autoFocus
        selectTextOnFocus
        onChangeText={(next) => {
          setName(next);
          setWrong(null);
        }}
        onSubmitEditing={() => done()}
        {...(maxLength === undefined ? {} : { maxLength })}
        {...(wrong === null ? {} : { error: wrong })}
        testID="org-name-field"
      />
      {offered.length === 0 ? null : (
        <View testID="org-name-offered">
          <Text variant="eyebrow">Metrics you already have</Text>
          {offered.map((each) => (
            <PressRow key={each} onPress={() => done(each)} accessibilityLabel={each} radius={radii.control} style={[styles.offer, compact && styles.touch]} hoverStyle={styles.hover} testID={`org-name-offer-${each}`}>
              <Text variant="rowTitle" numberOfLines={1}>{each}</Text>
            </PressRow>
          ))}
        </View>
      )}
      <DialogActions>
        <Button kind="quiet" label="Cancel" onPress={onClose} testID="org-name-cancel" />
        <Button kind="primary" label={does} disabled={!ready} onPress={() => done()} testID="org-name-done" />
      </DialogActions>
    </Dialog>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    offer: { minHeight: 32, justifyContent: "center", paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.control },
    touch: { minHeight: layout.minTouchTarget },
    hover: { backgroundColor: colors.chipFill },
  });
