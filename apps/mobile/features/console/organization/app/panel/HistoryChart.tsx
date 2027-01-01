import { useState } from "react";
import { Platform, Pressable, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { Circle, Line, Path, Svg, Text as SvgText } from "react-native-svg";
import { Text } from "../../../../design/components/Text";
import { useColors, useThemedStyles, type Colors, type Shadows } from "../../../../design/theme";
import { fonts, pointerType, radii, space } from "../../../../design/tokens";
import { hitStrips } from "../../../files/data/trendPoints";
import type { OrgMetric } from "../model";
import { barOf, type Reading } from "../readingWords";
import { datesShown, historyOf, shortDate } from "./historyScale";

const HEIGHT = 170;
const PAD = { left: 54, right: 18, top: 18, bottom: 30 };
const TIP = 132;

/**
 * A metric's readings over time against its target. Resting on the chart, or pressing it on a phone, says the nearest
 * reading and when it was; a screen reader has every one of them as a row of its own.
 */
export function HistoryChart({ metric, reading }: { metric: OrgMetric; reading: Reading }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const history = historyOf(metric, reading);
  if (history === null) return null;
  const { points, target, ticks, low, high } = history;
  const y = (value: number) => PAD.top + (HEIGHT - PAD.top - PAD.bottom) * (1 - (value - low) / (high - low));
  const x = (i: number) => PAD.left + ((width - PAD.left - PAD.right) * (i + 0.35)) / (points.length - 0.5);
  const at = picked === null ? undefined : points[picked];
  const strips = hitStrips(points.map((_, i) => x(i)), width);
  const words = { fontSize: pointerType.meta, fontFamily: fonts.body, fill: colors.muted };
  const last = points[points.length - 1]!.value;
  const targetY = target === null ? 0 : y(target);
  // Under its line where the readings end just above it, or where there is no room over it.
  const under = target !== null && (targetY < 26 || (last > target && Math.abs(y(last) - targetY) < 26));
  return (
    <View style={styles.chart} onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)} testID="org-history">
      {width === 0 ? null : (
        <Svg width={width} height={HEIGHT} aria-hidden>
          {ticks.map((tick) => (
            <Line key={tick.at} x1={PAD.left} x2={width - PAD.right} y1={y(tick.at)} y2={y(tick.at)} stroke={colors.line} strokeWidth={1} />
          ))}
          {ticks.map((tick) => (
            <SvgText key={`said-${tick.at}`} x={PAD.left - 10} y={y(tick.at) + 4} textAnchor="end" {...words}>{tick.said}</SvgText>
          ))}
          {datesShown(points.length, width - PAD.left - PAD.right).map((i) => (
            <SvgText key={i} x={x(i)} y={HEIGHT - 8} textAnchor="middle" {...words}>{shortDate(points[i]!.date)}</SvgText>
          ))}
          {target === null ? null : (
            <>
              <Line x1={PAD.left} x2={width - PAD.right} y1={targetY} y2={targetY} stroke={colors.text2} strokeWidth={1.5} strokeDasharray="5 5" />
              <SvgText x={PAD.left + 6} y={targetY + (under ? 16 : -7)} {...words} fill={colors.text2}>{`Target ${barOf(metric.target!)}`}</SvgText>
            </>
          )}
          <Path d={points.map((point, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(point.value).toFixed(1)}`).join("")} fill="none" stroke={colors.noteLink} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          {at === undefined ? null : <Circle cx={x(picked!)} cy={y(at.value)} r={4} fill={colors.noteSheet} stroke={colors.noteLink} strokeWidth={2} />}
        </Svg>
      )}
      {width === 0
        ? null
        : strips.map((strip, i) => (
            <Pressable
              key={i}
              // Not a control: nothing opens, so the keyboard walks past and a screen reader hears the reading.
              {...(Platform.OS === "web" ? { tabIndex: -1 as const, role: "img" as const } : {})}
              accessibilityLabel={`${points[i]!.said}${points[i]!.date === "" ? "" : `, ${points[i]!.date}`}`}
              onHoverIn={() => setPicked(i)}
              onHoverOut={() => setPicked((was) => (was === i ? null : was))}
              onPress={() => setPicked(i)}
              style={[styles.strip, { left: strip.left, width: strip.width }]}
              testID={`org-history-${i}`}
            />
          ))}
      {at === undefined ? null : (
        <View style={[styles.tip, { left: Math.min(width - TIP, Math.max(0, x(picked!) - TIP / 2)), ...(y(at.value) > 62 ? { bottom: HEIGHT - y(at.value) + 10 } : { top: y(at.value) + 10 }) }]} testID="org-history-tip">
          <Text variant="rowTitle" style={styles.value}>{at.said}</Text>
          {at.date === "" ? null : <Text variant="rowSub" numberOfLines={1}>{at.date}</Text>}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    chart: { height: HEIGHT, marginTop: space.x3 },
    strip: { position: "absolute", top: 0, height: HEIGHT, cursor: "auto" },
    tip: { position: "absolute", width: TIP, pointerEvents: "none", alignItems: "center", paddingVertical: space.x1, paddingHorizontal: space.x2, borderRadius: radii.control, backgroundColor: colors.menuSurface, boxShadow: shadows.floating },
    value: { fontWeight: "600" },
  });
