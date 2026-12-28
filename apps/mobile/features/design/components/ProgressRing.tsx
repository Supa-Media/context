import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Circle, Svg } from "react-native-svg";
import { useColors } from "../theme";
import { pointerType } from "../tokens";
import { useHoverTitle } from "../useHoverTitle";
import { Text } from "./Text";

const length = Math.PI * 38;

/** A compact fraction with a visible label. The enclosing row supplies the accessible description. */
export function ProgressRing({ fraction, label, detail, testID }: {
  fraction: number;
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
        <Svg width={42} height={42} viewBox="0 0 42 42">
          <Circle cx={21} cy={21} r={19} fill="none" stroke={colors.line} strokeWidth={2.5} />
          {progress > 0 && <Circle cx={21} cy={21} r={19} fill="none" stroke={colors.accent} strokeWidth={2.5}
            strokeDasharray={[length, length]} strokeDashoffset={length * (1 - progress)} transform="rotate(-90 21 21)" />}
        </Svg>
      </View>
      <Text style={[styles.value, { color: colors.text }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  value: { fontSize: pointerType.meta, fontVariant: ["tabular-nums"], fontWeight: "600" },
});
