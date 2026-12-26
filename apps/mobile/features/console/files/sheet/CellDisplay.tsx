/**
 * How a stored value looks in its cell, by the column's type. Colour is never
 * the only signal: a select says its word, a person says the name, a value
 * that does not fit keeps its text and gets a wavy underline and a tooltip.
 */

import { Icon } from "../../../design/components/Icon";
import { Linking, StyleSheet, View, type TextStyle } from "react-native";
import { cellProblem } from "../../../../../mcp/src/sheets/csv.js";
import { Text } from "../../../design/components/Text";
import { PersonFace } from "../../faces/PersonFace";
import { pointerType, radii, space } from "../../../design/tokens";
import { useFieldFont } from "../../../design/fieldFont";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { splitOptions } from "../../../../../mcp/src/sheets/csv.js";
import { displayText, type ColumnType } from "./sheetModel";

import { CHIP_GAP, chipsThatFit, LINE_HEIGHT, WRAP_LINES } from "./columnLayout";


/** The chip tints a select cell cycles through, by the option's first-seen order. */
export function optionTone(colors: Colors, index: number): { dot: string; wash: string } {
  const tones = [
    { dot: colors.accent, wash: colors.accentDim },
    { dot: colors.ok, wash: colors.okWash },
    { dot: colors.warn, wash: colors.warnWash },
    { dot: colors.crit, wash: colors.critWash },
    { dot: colors.chromeMuted, wash: colors.chipFill },
  ];
  return tones[index % tones.length];
}

export function CellDisplay({
  type,
  text,
  optionIndex,
  options = [],
  wrap = false,
  room = 0,
}: {
  type: ColumnType;
  text: string;
  /** Where a select's value is among the column's options, first seen first. */
  optionIndex: number;
  /** A multi-select column's options, first seen first, which pick each chip's tint. */
  options?: readonly string[];
  /** The column wraps: text runs onto more lines, and chips onto more rows. */
  wrap?: boolean;
  /** The width the cell's content has, for how many chips fit on one line. */
  room?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const problem = cellProblem(type, text);
  // The grid's own size: the interface's on a pointer, the field size on a phone, as the approved design has it.
  const size = useFieldFont(pointerType.ui)?.fontSize ?? pointerType.ui;
  const font = { fontSize: size, lineHeight: Math.round(size * 1.4) };

  if (problem) {
    // A tooltip on the web; the same words as an accessibility hint everywhere.
    const tooltip = { title: problem };
    return (
      <Text variant="body" numberOfLines={1} style={[styles.text, font, styles.misfit]} testID="sheet-misfit" accessibilityHint={problem} {...tooltip}>
        {text}
      </Text>
    );
  }
  if (type === "checkbox") {
    const checked = text.trim() === "true";
    return (
      // The drawing only: the cell is the control, and its name says whether it is ticked (`SheetGrid`).
      <View
        aria-hidden
        testID="sheet-checkbox"
        style={[styles.box, checked && { backgroundColor: colors.accent, borderColor: colors.accent }]}
      >
        {checked ? <Icon name="check" size={12} color={colors.ground} /> : null}
        {/* The tick sits on the accent, so it takes the ground colour, which reads on both palettes. */}
      </View>
    );
  }
  if (text.trim() === "") return <Text variant="meta" style={styles.muted}>—</Text>;
  if (type === "multiselect") {
    const words = splitOptions(text) as string[];
    const shown = wrap ? words.length : chipsThatFit(words, room);
    const more = words.length - shown;
    return (
      <View style={[styles.chips, wrap && styles.chipsWrap]} testID="sheet-chips">
        {words.slice(0, shown).map((word) => {
          const tone = optionTone(colors, Math.max(0, options.indexOf(word)));
          return (
            <View key={word} style={[styles.chip, styles.chipInRow, { backgroundColor: tone.wash }]}>
              <View style={[styles.dot, { backgroundColor: tone.dot }]} />
              <Text variant="body" numberOfLines={1} style={[styles.text, font]}>
                {word}
              </Text>
            </View>
          );
        })}
        {more > 0 ? (
          <View style={styles.more} accessibilityLabel={`${more} more`} testID="sheet-chips-more">
            <Text variant="meta" style={styles.moreText}>{`+${more}`}</Text>
          </View>
        ) : null}
      </View>
    );
  }
  if (type === "select") {
    const tone = optionTone(colors, optionIndex);
    return (
      <View style={[styles.chip, { backgroundColor: tone.wash }]}>
        <View style={[styles.dot, { backgroundColor: tone.dot }]} />
        <Text variant="body" numberOfLines={1} style={[styles.text, font]}>
          {text}
        </Text>
      </View>
    );
  }
  if (type === "person") {
    // A person's face is the one drawn everywhere (`PersonFace`: photo, workspace icon, else a brush drawing), never a letter.
    return (
      <View style={styles.person}>
        <PersonFace name={text.trim()} size={20} />
        <Text variant="body" numberOfLines={1} style={[styles.text, font]}>
          {text}
        </Text>
      </View>
    );
  }
  if (type === "link") {
    // The link press is the inner Text's, so it opens the link and the cell beneath does not select.
    return (
      <Text
        variant="body"
        numberOfLines={wrap ? WRAP_LINES : 1}
        style={[styles.link, font]}
        accessibilityRole="link"
        onPress={() => {
          void Linking.openURL(text.trim());
        }}
      >
        {text.trim().replace(/^https?:\/\//i, "")}
      </Text>
    );
  }
  return (
    <Text
      variant="body"
      numberOfLines={wrap ? WRAP_LINES : 1}
      style={[styles.text, font, type === "usd" || type === "number" ? styles.number : null]}
    >
      {displayText(type, text)}
    </Text>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // Every kind of cell draws its line at the same height, so the values of a row sit level.
    text: { color: colors.text, flexShrink: 1, lineHeight: LINE_HEIGHT },
    muted: { color: colors.chromeMuted },
    number: { fontVariant: ["tabular-nums"], textAlign: "right" },
    misfit: {
      color: colors.critText,
      textDecorationLine: "underline",
      textDecorationStyle: "wavy",
      textDecorationColor: colors.crit,
    } as unknown as TextStyle,
    link: { color: colors.noteLink, flexShrink: 1, lineHeight: LINE_HEIGHT },
    box: {
      width: 16,
      height: 16,
      // Centred on the words of the row's other cells.
      marginTop: 2,
      borderRadius: radii.sm,
      borderWidth: 1.5,
      borderColor: colors.lineStrong,
      alignItems: "center",
      justifyContent: "center",
    },
    // Hugs its text, as the approved grid's chips do, rather than filling the cell.
    chip: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      height: 22,
      paddingHorizontal: space.x2,
      borderRadius: radii.sm,
      maxWidth: "100%",
    },
    chips: { flexDirection: "row", alignItems: "center", gap: CHIP_GAP, maxWidth: "100%", overflow: "hidden" },
    chipsWrap: { flexWrap: "wrap" },
    chipInRow: { flexShrink: 1, minWidth: 0 },
    more: { height: 22, paddingHorizontal: 6, borderRadius: radii.sm, backgroundColor: colors.chipFill, justifyContent: "center" },
    moreText: { color: colors.muted, fontVariant: ["tabular-nums"] },
    dot: { width: 7, height: 7, borderRadius: 2 },
    person: { flexDirection: "row", alignItems: "center", gap: space.x2, maxWidth: "100%" },
  });
