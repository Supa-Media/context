/**
 * The pieces every data page shares, drawn as the data sources boards draw
 * them: a section's head, the two button shapes, a formula's chips and a
 * metric's small trend. Sizes are the board's on the app's scale (11.5 and
 * 12.5 are 12; 10.5 is 11) and radii are the app's tokens.
 */

import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Text } from "../../../design/components/Text";
import { fonts, pointerType, radii, touchType } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { Trend, trendGeometry } from "../folderPage/areas/Trend";
import { SourceMark } from "./Marks";
import type { Part } from "./workOut";

/** "Metrics" with its quiet note on the right, in sentence case. */
export function SectionHead({ title, right, compact = false }: { title: string; right?: ReactNode; compact?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.sect, compact && styles.sectCompact]}>
      <Text variant="eyebrow" role="heading" aria-level={3}>
        {title}
      </Text>
      {right === undefined || right === null ? null : typeof right === "string" ? <Text style={styles.sectRight}>{right}</Text> : right}
    </View>
  );
}

/** A quiet link on a section's head: "Open about.md". */
export function SectionLink({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable role="link" onPress={onPress} accessibilityLabel={label} style={styles.linkBox}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

/**
 * A data page's button: the shared `Button` (solid primary, or the 1px outline for the rest) at the
 * place's size, 36 on a desktop and 44 on a phone, stretched in a row there. A square one is only its
 * glyph, drawn as an outline box.
 */
export function DataButton({
  label,
  kind = "sec",
  leading,
  onPress,
  compact = false,
  square = false,
  testID,
}: {
  label: string;
  kind?: "sec" | "pri";
  leading?: ReactNode;
  onPress: (anchor: { x: number; y: number }) => void;
  compact?: boolean;
  /** Just its glyph: `label` is then only its accessible name. */
  square?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  if (!square) {
    return (
      <Button
        label={label}
        kind={kind === "pri" ? "primary" : "quiet"}
        size={compact ? "lg" : "md"}
        {...(leading === undefined ? {} : { leading })}
        onPress={() => onPress({ x: 0, y: 0 })}
        {...(testID === undefined ? {} : { testID })}
        {...(compact ? { style: { flexGrow: 1, flexBasis: 0 } } : {})}
      />
    );
  }
  return (
    <Pressable
      role="button"
      accessibilityLabel={label}
      onPress={(event) => onPress({ x: event.nativeEvent.pageX ?? 0, y: event.nativeEvent.pageY ?? 0 })}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      testID={testID}
      style={({ pressed }) => [styles.square, compact && styles.squareCompact, hovered && styles.hover, pressed && styles.pressed]}
    >
      {leading}
    </Pressable>
  );
}

/**
 * A metric's recent periods as a muted trend, at the board's 48 × 16 (18 on a phone). Always the
 * "unknown" state: a trend is never coloured green or amber, so a number is never a status.
 */
export function Spark({ series, target, compact = false }: { series: readonly number[]; target: number | null; compact?: boolean }) {
  const geometry = trendGeometry(series, target);
  if (geometry === null) return <View style={{ width: 48, height: compact ? 18 : 16 }} />;
  return compact ? (
    <Trend geometry={geometry} state="unknown" width={48} height={18} stroke={1.8} dash="3 3" dashWidth={1.2} dot={2.8} />
  ) : (
    <Trend geometry={geometry} state="unknown" width={48} height={16} stroke={1.4} dot={2.2} />
  );
}

/** A latest value in plain ink, tabular; muted when hidden. Numbers are never coloured. */
export function ValueText({ text, compact = false, hidden = false }: { text: string; compact?: boolean; hidden?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text numberOfLines={1} style={[styles.value, compact && styles.valueCompact, hidden && styles.hiddenValue]}>
      {text}
    </Text>
  );
}

/**
 * A formula as chips: the function word in mono, then a chip per column —
 * the source's mark and dataset in muted words on the first, the column in bold —
 * the operators between, and the period after in the quietest grey.
 */
export function FormulaChips({ parts, period, large = false }: { parts: readonly Part[]; period?: string | null; large?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.formula, large && styles.formulaLarge]} testID="formula-chips">
      {parts.map((part, at) => {
        switch (part.t) {
          case "fn":
            return (
              <Text key={at} style={styles.fn}>
                {part.text}
              </Text>
            );
          case "chip":
            return (
              <View key={at} style={styles.chip} {...(part.name === undefined ? {} : { accessibilityLabel: part.name })}>
                {part.dataset === null ? null : <SourceMark kind={part.kind} size={13} />}
                {part.dataset === null ? null : (
                  <Text style={styles.chipDataset} numberOfLines={1}>
                    {part.dataset}
                  </Text>
                )}
                <Text style={styles.chipColumn} numberOfLines={1}>
                  {part.column}
                </Text>
              </View>
            );
          case "filter":
            return (
              <View key={at} style={[styles.chip, styles.filter]}>
                <Text style={styles.chipDataset} numberOfLines={1}>
                  {part.text}
                </Text>
              </View>
            );
          default:
            return (
              <Text key={at} style={styles.op}>
                {part.text}
              </Text>
            );
        }
      })}
      {period === undefined || period === null || period === "" ? null : (
        <Text style={styles.period} numberOfLines={1}>
          {period}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    sect: { flexDirection: "row", alignItems: "baseline", gap: 10, marginTop: 6, marginBottom: 10 },
    sectCompact: { marginTop: 8 },
    sectRight: { marginLeft: "auto", fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    linkBox: { marginLeft: "auto" },
    link: { fontSize: pointerType.meta, lineHeight: 16, color: colors.accentText, fontWeight: "500" },
    // The square button: an outline box at the regular height, 36 (44 on a phone).
    square: {
      width: 36,
      height: 36,
      borderRadius: radii.control,
      borderWidth: 1,
      borderColor: colors.lineStrong,
      backgroundColor: "transparent",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    squareCompact: { width: 44, height: 44 },
    hover: { opacity: 0.9 },
    pressed: { opacity: 0.82 },
    value: { fontSize: pointerType.ui, lineHeight: 18, fontWeight: "600", color: colors.text, flexShrink: 0, fontVariant: ["tabular-nums"] },
    valueCompact: { fontSize: touchType.ui, lineHeight: 20 },
    hiddenValue: { color: colors.muted, fontWeight: "500" },
    formula: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0, overflow: "hidden" },
    formulaLarge: { gap: 5, flexWrap: "wrap" },
    fn: { fontFamily: fonts.mono, fontSize: pointerType.meta, lineHeight: 16, color: colors.text2 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      height: 20,
      paddingLeft: 4,
      paddingRight: 6,
      borderRadius: radii.xs,
      backgroundColor: colors.chipFill,
      borderWidth: 1,
      borderColor: colors.line,
      // The chip gives way before the period does: its dataset name ends in "…", the period stays whole.
      flexShrink: 1,
      minWidth: 0,
    },
    filter: { backgroundColor: colors.hintWash, borderColor: colors.hintBorder, paddingLeft: 6 },
    chipDataset: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted, flexShrink: 1 },
    chipColumn: { fontSize: pointerType.meta, lineHeight: 16, color: colors.text, fontWeight: "600", flexShrink: 0 },
    op: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted, paddingHorizontal: 2 },
    period: { fontSize: pointerType.meta, lineHeight: 16, color: colors.chromeMuted, paddingLeft: 4, flexShrink: 0 },
  });
