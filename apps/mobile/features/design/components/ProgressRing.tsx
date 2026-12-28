import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Path, Svg } from "react-native-svg";
import { useColors } from "../theme";
import { pointerType } from "../tokens";
import { useHoverTitle } from "../useHoverTitle";
import { Text } from "./Text";
import { RING_BOX, ringPath } from "./sketch/ringGeometry";

/** A compact fraction with a visible label. The enclosing row supplies the accessible description. */
export function ProgressRing({ fraction, label, detail, seed, testID }: {
  fraction: number;
  seed: string;
  label: string;
  detail: string;
  testID?: string;
}) {
  const colors = useColors();
  const ref = useRef<View>(null);
  useHoverTitle(ref, detail);
  const progress = Math.max(0, Math.min(1, fraction));
  return (
    <View style={styles.ring} ref={ref} testID={testID}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width={38} height={38} viewBox={`0 0 ${RING_BOX} ${RING_BOX}`} fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <Path d={ringPath(1.03, 7.7, seed)} stroke={colors.muted} strokeWidth={0.65} opacity={0.55} />
          {progress > 0 && <Path d={ringPath(progress, 7.7, seed)} stroke={progress === 1 ? colors.ok : colors.statusWarn} strokeWidth={1.25} />}
        </Svg>
      </View>
      <Text style={[styles.value, { color: colors.text }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { width: 38, height: 38, alignItems: "center", justifyContent: "center" },
  value: { fontSize: pointerType.meta, fontVariant: ["tabular-nums"], fontWeight: "600" },
});
