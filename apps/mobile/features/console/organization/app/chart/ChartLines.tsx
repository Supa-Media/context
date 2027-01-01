import { memo, useMemo } from "react";
import { StyleSheet } from "react-native";
import { Path, Svg } from "react-native-svg";
import { handLine, pathOf, seededRandom } from "../../../../design/components/sketch/sketchGeometry";
import { useColors } from "../../../../design/theme";
import type { Plan } from "./plan";

/** A steadier hand than a mark round a word: these run the length of the paper. */
const MESS = 0.45;

/** The pencil lines from each position to its team. */
export const ChartLines = memo(function ChartLines({ plan }: { plan: Plan }) {
  const colors = useColors();
  const d = useMemo(
    () =>
      plan.lines
        .map((points, i) => {
          const random = seededRandom(7 + i * 13);
          return points.slice(1).map((to, j) => pathOf(handLine(points[j]!, to, random, MESS))).join("");
        })
        .join(""),
    [plan],
  );
  return (
    <Svg width={plan.w} height={plan.h} style={styles.lines} pointerEvents="none" aria-hidden>
      <Path d={d} fill="none" stroke={colors.text2} strokeWidth={1.5} strokeLinecap="round" opacity={0.55} />
    </Svg>
  );
});

const styles = StyleSheet.create({ lines: { position: "absolute", left: 0, top: 0, overflow: "visible" } });
