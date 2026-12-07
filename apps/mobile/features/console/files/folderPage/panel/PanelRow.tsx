/**
 * A row of the side panel's values: a label in the left column and what it
 * holds beside it, and the "press to change" value that opens a menu under
 * itself (`Value`). Shared by the task values (`PanelProperties.tsx`) and the
 * project rows (`PanelProjectRows.tsx`), so both read the same.
 */

import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { Anchor } from "../tasks/QuickAddParts";

/** A project's panel in the redesign: rows at the approved mock's height (about 26 rather than 32). */
export const DenseRows = createContext(false);

export function Row({ label, testID, children }: { label: string; testID: string; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const dense = useContext(DenseRows);
  return (
    <View style={[styles.row, dense && styles.rowDense]}>
      <Text variant="tree" style={[styles.key, dense && styles.keyDense]}>
        {label}
      </Text>
      <View style={[styles.cell, dense && styles.cellDense]} testID={testID}>
        {children}
      </View>
    </View>
  );
}

/** A value that opens its menu under itself when pressed; plain words for somebody who may not write. */
export function Value({
  editable,
  onOpen,
  label,
  testID,
  children,
}: {
  editable: boolean;
  onOpen: (anchor: Anchor) => void;
  label: string;
  testID: string;
  children: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const node = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const dense = useContext(DenseRows);
  if (!editable) return <View style={styles.value}>{children}</View>;
  return (
    <View ref={node} collapsable={false}>
      <Pressable
        onPress={() => {
          onOpen(null);
          node.current?.measureInWindow?.((x, y, _width, height) => onOpen({ x, y: y + height + 4 }));
        }}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        role="button"
        aria-haspopup="menu"
        accessibilityLabel={label}
        style={[styles.press, dense && styles.pressDense, hovered && styles.pressHover]}
        testID={testID}
      >
        {children}
      </Pressable>
    </View>
  );
}

export function Remove({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const colors = useColors();
  return (
    <Pressable onPress={onPress} role="button" accessibilityLabel={label} hitSlop={6} testID={testID}>
      <Icon name="close" size={10} color={colors.chromeMuted} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "flex-start", gap: space.x3, minHeight: 32 },
    key: { width: 80, flexShrink: 0, paddingTop: 5, color: colors.chromeMuted },
    cell: { flexGrow: 1, flexShrink: 1, minWidth: 0, justifyContent: "center", minHeight: 30 },
    value: { flexDirection: "row", alignItems: "center", gap: space.x2, color: colors.text },
    press: { flexDirection: "row", alignItems: "center", gap: space.x2, alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: space.x2, marginLeft: -space.x2, borderRadius: radii.sm },
    pressHover: { backgroundColor: colors.surface3 },
    rowDense: { minHeight: 26 },
    keyDense: { paddingTop: 3 },
    cellDense: { minHeight: 24 },
    pressDense: { paddingVertical: 2 },
  });
