/**
 * One 32px row of a bot's Setup tab (projects/bot-runner panel mock v3, approved by Dev 2026-12-12): a label, its
 * value on the right, and either what it opens in place (its children) or one action (`onPress`, its value drawn as a
 * link, like Copy). With neither, it is a plain fact. Where it works (`BotWorksRows.tsx`) uses it too.
 *
 * On a phone (compact, under 880) the row is 44px tall for touch and its value ends in an ellipsis at the column edge
 * (A-B4, option A, Sayo 2026-12-13; Urkel spec t_ifcl). Desktop keeps the 32px rows.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";

export interface SetupRowProps {
  label: string;
  value: string;
  testID: string;
  /** One action: the value reads as a link. */
  onPress?: () => void;
  /** What the row opens in place. */
  children?: React.ReactNode;
}

export function SetupRow({ label, value, testID, onPress, children }: SetupRowProps) {
  const styles = useThemedStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const touch = densityFor(useWindowDimensions().width) === "compact";
  const opens = children !== undefined && children !== null && children !== false;
  if (!opens && onPress === undefined) {
    return (
      <View style={[styles.row, touch && styles.touch]} testID={testID}>
        <Text variant="tree" style={styles.label}>{label}</Text>
        <Text variant="tree" style={styles.value} numberOfLines={1}>{value}</Text>
      </View>
    );
  }
  return (
    <View>
      <Pressable
        role="button"
        {...(opens ? { "aria-expanded": open } : {})}
        accessibilityLabel={`${label}, ${value}`}
        onPress={() => (opens ? setOpen(!open) : onPress?.())}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, touch && styles.touch, styles.pressable, ((opens && open) || hovered) && styles.rowOn]}
        testID={testID}
      >
        <Text variant="tree" style={styles.label}>{label}</Text>
        <Text variant="tree" style={[styles.value, !opens && styles.action]} numberOfLines={1}>{value}</Text>
      </Pressable>
      {opens && open ? <View style={styles.list} testID={`${testID}-open`}>{children}</View> : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32 },
    touch: { minHeight: 44 },
    pressable: { paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    rowOn: { backgroundColor: colors.chipFill },
    label: { flexGrow: 1, flexShrink: 0 },
    value: { color: colors.text, flexShrink: 1, maxWidth: "62%", textAlign: "right" },
    action: { color: colors.noteLink },
    list: { gap: space.x2, paddingTop: space.x1, paddingBottom: space.x2 },
  });
