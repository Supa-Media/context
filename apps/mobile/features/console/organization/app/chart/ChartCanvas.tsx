import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { radii, space } from "../../../../design/tokens";
import { FootFade } from "../../../phoneShell/PageFades";
import { useOrg } from "../orgUi";
import { usePhoneFoot } from "../phone/usePhoneFoot";
import { ChartCardView } from "./ChartCards";
import { ChartKey } from "./ChartKey";
import { ChartLines } from "./ChartLines";
import { ChartTools } from "./ChartTools";
import { PHONE_TOOLS } from "./sizes";
import { openOn, useStill } from "./still";
import { usePaper } from "./usePaper";
import { usePlan } from "./usePlan";
import type { Size } from "./view";

/** Two presses this close together are one double press. */
const DOUBLE_MS = 350;

/**
 * The chart in the phone and tablet apps: the same cards on the same paper as a computer's, dragged with one finger and
 * zoomed with two. Everything a drag of a card does on a computer is in the menus, so nothing here has to be carried.
 */
export function ChartCanvas() {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const still = useStill(ui);
  const phoneFoot = usePhoneFoot();
  const foot = ui.compact ? phoneFoot + PHONE_TOOLS : undefined;
  const [box, setBox] = useState<Size | null>(null);
  const made = usePlan(box);
  const { gesture, moved, zoom, fit } = usePaper(made?.plan ?? null, box, foot);
  const last = useRef({ id: "", at: 0 });
  const press = (id: string) => {
    const again = !ui.compact && last.current.id === id && Date.now() - last.current.at < DOUBLE_MS;
    last.current = { id, at: Date.now() };
    if (again && ui.team?.id !== id && ui.model.seats.some((seat) => seat.parent === id)) ui.setTeam(id);
    else ui.openPanel({ kind: "seat", id });
  };
  // Clear of a phone's bar of tabs, which floats over the paper.
  const bottom = ui.compact ? phoneFoot : space.x4;
  return (
    <GestureHandlerRootView style={styles.page}>
      <GestureDetector gesture={gesture}>
        {/* It stays put while the paper moves. Measured once and kept while the panel is open, so opening it never lays the chart out again. */}
        <View
          style={styles.page}
          collapsable={false}
          role="region"
          aria-label="Organization chart"
          testID="org-chart"
          onLayout={({ nativeEvent: { layout } }) => setBox((was) => (was !== null && (ui.open !== null || (was.width === layout.width && was.height === layout.height)) ? was : { width: layout.width, height: layout.height }))}
        >
          {made === null ? null : (
            <Animated.View style={[styles.world, { width: made.plan.w, height: made.plan.h }, moved]} testID="org-world">
              <ChartLines plan={made.plan} />
              {made.plan.nodes.map((node) => <ChartCardView key={node.key} node={node} rows={made.rowsOf(node.key)} hauled={null} onPressSeat={press} still={still} open={openOn(ui, node.card)} naming={null} />)}
            </Animated.View>
          )}
        </View>
      </GestureDetector>
      {ui.compact ? <FootFade over={PHONE_TOOLS} /> : null}
      {ui.show.areas ? <View style={[styles.key, { bottom }]}><ChartKey touch={ui.compact} /></View> : null}
      <View style={[styles.tools, { bottom }]}><ChartTools zoom={zoom} fit={fit} touch /></View>
    </GestureHandlerRootView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, overflow: "hidden" },
    world: { position: "absolute", left: 0, top: 0, transformOrigin: [0, 0, 0] },
    key: { position: "absolute", left: space.x4, borderRadius: radii.xs, backgroundColor: colors.ground },
    tools: { position: "absolute", right: space.x4 },
  });
