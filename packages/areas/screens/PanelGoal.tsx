/** An area's goal, changed where it stands: its shape from a menu, never typed (Dev2, 2026-11-26), and its number beside it. */
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text, TextField } from "@context/sdk/screens";
import type { AreaGoal } from "./contract";
import { Pick, valueType } from "./Pick";

export function PanelGoal({ goal, compact }: { goal: AreaGoal; compact: boolean }) {
  const { shape, shapes, bar, save } = goal;
  // With no number yet, the shape picked waits here for one.
  const [picked, setPicked] = useState(shape);
  const [text, setText] = useState(bar);
  useEffect(() => setPicked(shape), [shape]);
  useEffect(() => setText(bar), [bar]);
  if (save === null) return <Text variant={valueType(compact)} testID="area-panel-goal">{bar === "" ? "None set" : [shape, bar].filter((each) => each !== null).join(" ")}</Text>;
  const commit = () => {
    if (text.trim() !== bar) save(picked, text.trim());
  };
  return (
    <View style={styles.goal}>
      {picked === null ? null : (
        <Pick
          label="Goal shape"
          says={picked}
          choices={shapes}
          picked={picked}
          compact={compact}
          besideField
          onPick={(next) => {
            setPicked(next);
            if (bar !== "" && next !== shape) save(next, text.trim());
          }}
          testID="area-panel-goal-shape"
        />
      )}
      <TextField
        label={picked === null ? "Goal" : `Goal, ${picked.toLowerCase()}`}
        labelHidden
        size="sm"
        containerStyle={styles.bar}
        value={text}
        placeholder="Set a goal"
        onChangeText={setText}
        onBlur={commit}
        onSubmitEditing={commit}
        testID="area-panel-goal"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  goal: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "stretch", gap: 8 },
  bar: { flex: 1, minWidth: 0 },
});
