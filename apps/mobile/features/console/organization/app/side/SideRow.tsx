import { useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { PickedName } from "../../../../design/components/PickedName";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { leading, pointerType, radii, space, touchType } from "../../../../design/tokens";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import { useStillOrg } from "../chart/still";

/** A heading over a group of rows in the list. */
export function SideHead({ children }: { children: string }) {
  const { compact } = useStillOrg();
  const styles = useThemedStyles(makeStyles);
  return <Text variant="listGroup" role="heading" aria-level={2} style={[styles.head, compact && styles.headTouch]}>{children}</Text>;
}

/** One row of the list: a face or a drawing, a name with maybe a line under it, and a count or a number. */
export function SideRow({ lead, name, sub, right, says, on = false, marked = false, depth = 0, onPress, testID }: {
  lead: ReactNode;
  name: string;
  sub?: string;
  right?: string;
  /** What `right` is, for a screen reader: "27 positions". */
  says?: string;
  /** What is on screen now. */
  on?: boolean;
  /** The highlighter behind its name: it is the pick, not only what is open. */
  marked?: boolean;
  depth?: number;
  onPress: () => void;
  testID: string;
}) {
  const { compact } = useStillOrg();
  const styles = useThemedStyles(makeStyles);
  const words = useRef<View | null>(null);
  useHoverTitle(words, sub === undefined ? name : `${name}, ${sub}`);
  return (
    <PressRow
      onPress={onPress}
      ariaCurrent={on}
      accessibilityLabel={[name, sub, says ?? right].filter(Boolean).join(", ")}
      style={[styles.row, sub !== undefined && styles.tall, compact && styles.touch, depth > 0 && { paddingLeft: space.x2 + depth * space.x4 }, on && styles.on]}
      hoverStyle={on ? undefined : styles.hover}
      radius={radii.control}
      testID={testID}
    >
      {lead}
      <View ref={words} style={styles.words}>
        <PickedName on={on && marked} seed={`org-team:${name}`}>
          <Text variant="rowTitle" numberOfLines={1} style={[compact && styles.nameTouch, on && marked && styles.picked]}>{name}</Text>
        </PickedName>
        {sub === undefined ? null : <Text variant="rowSub" numberOfLines={1} style={styles.quiet}>{sub}</Text>}
      </View>
      {right === undefined ? null : <Text variant="rowSub" style={[styles.right, styles.quiet]}>{right}</Text>}
    </PressRow>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { color: colors.frameMuted, paddingHorizontal: space.x2, paddingTop: space.x4, paddingBottom: space.x1 },
    headTouch: { fontSize: pointerType.lede, lineHeight: leading(pointerType.lede, 1.4), paddingTop: space.x6 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 36, paddingHorizontal: space.x2, borderRadius: radii.control },
    tall: { minHeight: 44 },
    touch: { minHeight: 52, gap: space.x3 },
    hover: { backgroundColor: colors.rowSelected },
    on: { backgroundColor: colors.rowSelected },
    words: { flex: 1, minWidth: 0 },
    nameTouch: { fontSize: touchType.ui, lineHeight: leading(touchType.ui, 1.4) },
    picked: { color: colors.pickInk, fontWeight: "600" },
    quiet: { color: colors.frameMuted },
    right: { flexShrink: 0, fontVariant: ["tabular-nums"] },
  });
