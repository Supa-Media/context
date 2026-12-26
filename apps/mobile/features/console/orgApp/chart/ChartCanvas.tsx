import { useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { space } from "../../../design/tokens";
import { useOrg } from "../orgUi";
import { ChartCardView } from "./ChartCards";
import { ChartKey } from "./ChartKey";
import { ChartLines } from "./ChartLines";
import { openOn, useStill } from "./still";
import { usePlan } from "./usePlan";

/** Two presses this close together are one double press. */
const DOUBLE_MS = 350;

/**
 * The chart in the tablet app: the same cards on the same paper, moved by scrolling. Everything a drag does on a computer
 * is in each card's menu, so nothing here has to be carried.
 */
export function ChartCanvas() {
  const ui = useOrg();
  const still = useStill(ui);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const made = usePlan(box);
  const last = useRef({ id: "", at: 0 });
  const press = (id: string) => {
    const again = last.current.id === id && Date.now() - last.current.at < DOUBLE_MS;
    last.current = { id, at: Date.now() };
    if (again && ui.team?.id !== id && ui.model.seats.some((seat) => seat.parent === id)) ui.setTeam(id);
    else ui.openPanel({ kind: "seat", id });
  };
  return (
    // Measured once and kept while the panel is open, so opening it never lays the chart out again.
    <View style={styles.page} testID="org-chart" onLayout={({ nativeEvent: { layout } }) => setBox((was) => (was !== null && ui.open !== null ? was : { width: layout.width, height: layout.height }))}>
      {made === null ? null : (
        <ScrollView contentContainerStyle={styles.pad}>
          <ScrollView horizontal contentContainerStyle={styles.pad}>
            <View style={{ width: made.plan.w, height: made.plan.h }}>
              <ChartLines plan={made.plan} />
              {made.plan.nodes.map((node) => <ChartCardView key={node.key} node={node} rows={made.rowsOf(node.key)} hauled={null} onPressSeat={press} still={still} open={openOn(ui, node.card)} naming={null} />)}
            </View>
          </ScrollView>
        </ScrollView>
      )}
      {ui.show.areas ? <View style={styles.key}><ChartKey /></View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  pad: { padding: space.x3, paddingBottom: space.x8 },
  key: { paddingHorizontal: space.x4, paddingVertical: space.x2 },
});
