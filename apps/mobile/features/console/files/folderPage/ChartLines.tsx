/**
 * The hairlines a chart of boxes hangs from, on the Areas chart (`AreasChart.tsx`) and the org chart
 * (`organization/page/OrgChartTree.tsx`): a stem under the top box, a bus across one row of columns, and a spine with an elbow to
 * each box stacked under another.
 */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { SideScroll } from "../../../design/components/SideScroll";
import { useThemedStyles, type Colors } from "../../../design/theme";

const LINE = 1;
/** The stem under the top box, and each column's drop from the bus. */
const DROP = 24;
const COLUMN = 232;
const COLUMN_GAP = 20;
/** A stacked box sits this far in from the box over it, its spine 8 left of it, under that box's face. */
const SUB_INSET = 28;
const SUB_GAP = 8;
/** Where a compact box's elbow meets it: the middle of its name line. */
const SUB_ELBOW = 17;

/** The stem under the top box, then the row of columns, which scrolls sideways past the page's edge. */
export function ChartRow({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <>
      <View style={styles.stem} testID="area-line" />
      {/* No room after the last column: it would push the row off the stem's centre, and the fade is gone at the end anyway. */}
      <SideScroll room={0} style={styles.scroll} contentContainerStyle={styles.scrollInner}>
        <View style={styles.row}>{children}</View>
      </SideScroll>
    </>
  );
}

/** One column under the bus: its stretch of the bus and its drop to the box. */
export function ChartColumn({ at, of, children, testID }: { at: number; of: number; children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const first = at === 0;
  const last = at === of - 1;
  return (
    <View style={styles.column} {...(testID === undefined ? {} : { testID })}>
      {of > 1 ? <View style={[styles.bus, first && styles.busFirst, last && styles.busLast]} testID="area-line" /> : null}
      <View style={styles.drop} />
      {children}
    </View>
  );
}

/** One box stacked under another, on its piece of the spine; the last one's piece stops at its elbow. */
export function ChartSub({ last, elbow = SUB_ELBOW, children }: { last: boolean; elbow?: number; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.sub}>
      <View style={[styles.subSpine, last ? { height: SUB_GAP + 1 + elbow + 1 } : styles.subSpineOn]} testID="area-line" />
      <View style={[styles.subElbow, { top: elbow }]} />
      {children}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    stem: { width: LINE, height: DROP, backgroundColor: colors.lineStrong },
    scroll: { width: "100%" },
    scrollInner: { flexGrow: 1, justifyContent: "center" },
    row: { flexDirection: "row", alignItems: "flex-start", gap: COLUMN_GAP },
    column: { width: COLUMN, flexShrink: 0, paddingTop: DROP, position: "relative" },
    bus: { position: "absolute", top: 0, left: -COLUMN_GAP / 2, right: -COLUMN_GAP / 2, height: LINE, backgroundColor: colors.lineStrong },
    busFirst: { left: "50%" },
    busLast: { right: "50%" },
    drop: { position: "absolute", top: 0, left: "50%", width: LINE, height: DROP, backgroundColor: colors.lineStrong },
    sub: { position: "relative", marginTop: SUB_GAP, marginLeft: SUB_INSET },
    subSpine: { position: "absolute", left: -8, top: -SUB_GAP - 1, width: LINE, backgroundColor: colors.lineStrong },
    subSpineOn: { bottom: 0 },
    subElbow: { position: "absolute", left: -8, width: 8, height: LINE, backgroundColor: colors.lineStrong },
  });
