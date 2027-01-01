/** The four drawings supplied by the console. The area itself announces the facts behind them. */
import { useState, type ComponentProps } from "react";
import { StyleSheet, View } from "react-native";
import { Circle, Line as Rule, Path, Svg } from "react-native-svg";
import type { Drawings } from "@context/areas/screens/app/contract";
import { Text } from "../../../../../design/components/Text";
import { SketchBox } from "../../../../../design/components/sketch/SketchBox";
import { RING_BOX, ringPath, TICK } from "../../../../../design/components/sketch/ringGeometry";
import { handLine, pathOf, seededRandom, seedOf, SKETCH_MESS } from "../../../../../design/components/sketch/sketchGeometry";
import { useColors } from "../../../../../design/theme";
import { pointerType, space } from "../../../../../design/tokens";
import { OwnerFace, type Face } from "../../Glyphs";

function Ring({ size, state, seed, part }: ComponentProps<Drawings["Ring"]>) {
  const colors = useColors();
  const ink = state === "fine" ? colors.ok : colors.muted;
  return (
    <View aria-hidden style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox={`0 0 ${RING_BOX} ${RING_BOX}`} fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
        <Path d={ringPath(1, 7, seed)} stroke={ink} strokeWidth={state === "slipping" ? 0.8 : 1.35}
          strokeDasharray={state === "quiet" ? "2 3" : undefined} opacity={state === "slipping" ? 0.6 : 1} />
        {state === "fine" ? <Path d={TICK} stroke={ink} strokeWidth={1.8} /> : null}
        {state === "slipping" ? <Path d={ringPath(Math.max(0, Math.min(part, 1)), 7, seed)} stroke={colors.statusWarn} strokeWidth={2.5} /> : null}
      </Svg>
    </View>
  );
}

function Tape({ seed, children }: ComponentProps<Drawings["Tape"]>) {
  // SketchBox measures the words and draws sketchStrokes("tape") behind them. Only the mark is decorative.
  const colors = useColors();
  return <SketchBox look="tape" color={colors.tapeWash} seed={seed} style={styles.tape}>{children}</SketchBox>;
}

type Chart = ComponentProps<Drawings["Line"]>;
type Point = readonly [number, number];
const FACE = 24;

function PencilLine({ values, height, goal, aim, days, seed, state, faces = [], thin, faceOf }: Chart & { faceOf: Lookup }) {
  const [width, setWidth] = useState(0);
  const colors = useColors();
  const full = faces.length > 0 || (!thin && height > 160);
  const ink = state === "slipping" ? colors.statusWarn : state === "fine" ? colors.ok : colors.muted;
  const limit = thin ? null : goal;
  const bottom = height - (full ? space.x7 : thin ? space.x1 : space.x3);
  const top = full ? FACE + space.x4 : thin ? space.x1 : space.x3;
  const edge = thin ? space.x1 : space.x2;
  const low = values.reduce((min, value) => Math.min(min, value), limit ?? values[0]!);
  const high = values.reduce((max, value) => Math.max(max, value), limit ?? values[0]!);
  const y = (value: number) => low === high ? (top + bottom) / 2 : bottom - ((value - low) / (high - low)) * (bottom - top);
  const points = values.map((value, i): Point => [edge + i * (width - 2 * edge) / (values.length - 1), y(value)]);
  const random = seededRandom(seedOf(seed));
  const d = pathOf(points.slice(1).flatMap((p, i) => handLine(points[i]!, p, random, SKETCH_MESS)));
  const last = points[points.length - 1]!;
  const labelCount = Math.min(days.length, Math.max(2, Math.min(5, Math.floor(width / 90))));
  return (
    <View aria-hidden pointerEvents="none" style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > edge * 2 ? (
        <>
          <Svg width={width} height={height} aria-hidden>
            {limit === null ? null : <Rule x1={edge} x2={width - edge} y1={y(limit)} y2={y(limit)}
              stroke={colors.muted} strokeWidth={1} strokeDasharray="4 4" opacity={0.65} />}
            <Path d={d} stroke={colors.text2} fill="none" strokeWidth={thin ? 1.1 : 1.6} strokeLinejoin="round" strokeLinecap="round" />
            {faces.map(({ at }, i) => {
              const point = points[at];
              return point ? <Rule key={i} x1={point[0]} x2={point[0]} y1={point[1] - space.x3} y2={point[1]} stroke={colors.muted} /> : null;
            })}
            {faces.map(({ at }, i) => {
              const point = points[at];
              return point ? <Circle key={i} cx={point[0]} cy={point[1]} r={2.5} fill={colors.text2} /> : null;
            })}
            <Circle cx={last[0]} cy={last[1]} r={thin ? 3 : 5} fill={ink} stroke={colors.noteSheet} strokeWidth={thin ? 1 : 2} />
          </Svg>
          {faces.map(({ at, who }, i) => {
            const point = points[at];
            if (!point) return null;
            const offset = faces.slice(0, i).filter((f) => f.at === at).length;
            const left = point[0] - FACE / 2 + (point[0] > width / 2 ? -1 : 1) * offset * (FACE - space.x1);
            return (
              <View key={i} style={[styles.pin, { left: Math.max(0, Math.min(width - FACE, left)), top: point[1] - FACE - space.x2 }]}>
                <OwnerFace face={faceOf(who)} size={FACE} />
              </View>
            );
          })}
          {full && limit !== null && aim ? <Text style={[styles.goal, { top: y(limit) - space.x5, color: colors.muted }]}>{aim[0]!.toUpperCase() + aim.slice(1)}</Text> : null}
          {full ? (
            <View style={styles.dates}>
              {Array.from({ length: labelCount }, (_, i) => (
                <Text key={i} numberOfLines={1} style={[styles.day, { color: colors.muted }]}>
                  {days[Math.round(i * (days.length - 1) / (labelCount - 1))]}
                </Text>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

type Lookup = (owner: string | null) => Face;

export function makeDrawings(faceOf: Lookup): Drawings {
  return {
    Ring,
    Tape,
    Line: (props) => <PencilLine {...props} faceOf={faceOf} />,
    Face: ({ who, size }) => <View aria-hidden><OwnerFace face={faceOf(who)} size={size} /></View>,
  };
}

const styles = StyleSheet.create({
  tape: { paddingVertical: space.x1, paddingHorizontal: space.x2, maxWidth: "100%", alignSelf: "flex-start" },
  pin: { position: "absolute" },
  goal: { position: "absolute", left: space.x1, fontSize: pointerType.meta },
  dates: { position: "absolute", bottom: 0, left: space.x1, right: space.x1, flexDirection: "row", justifyContent: "space-between" },
  day: { fontSize: pointerType.meta, flexShrink: 1 },
});
