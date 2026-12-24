/** The page's own frame: its columns and the bar over each. */

import { StyleSheet } from "react-native";
import { radii, space } from "../../../design/tokens";
import type { Colors } from "../../../design/theme";

export const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    foot: { paddingHorizontal: space.x3, paddingVertical: space.x2 },
    page: { flex: 1, minHeight: 0, minWidth: 0, backgroundColor: colors.surface },
    across: { flexDirection: "row" },
    list: { flexShrink: 0, borderRightWidth: 1, borderRightColor: colors.line },
    sheet: { backgroundColor: colors.noteSheet, minWidth: 0 },
    side: { flexShrink: 0, borderLeftWidth: 1, borderLeftColor: colors.line },
    grow: { flex: 1 },
    /** The asks list's first wait fills the column, so its Loading sits mid-height (SUPA-336). */
    waitFill: { flexGrow: 1 },
    middle: { flex: 1, minHeight: 0, minWidth: 0 },
    middleBar: { paddingRight: space.x3 },
    split: { flex: 1, minHeight: 0, flexDirection: "row" },
    topics: { flexShrink: 0, minHeight: 0 },
    topicsNarrow: { paddingTop: space.x2, paddingHorizontal: space.x2, paddingBottom: space.x4 },
    thread: { flex: 1, minWidth: 0, minHeight: 0, borderLeftWidth: 1, borderLeftColor: colors.line, backgroundColor: colors.surface },
    column: { width: "100%", maxWidth: 688, alignSelf: "center", paddingHorizontal: space.x6, paddingTop: space.x5, paddingBottom: space.x6 },
    columnTouch: { paddingHorizontal: space.x4, paddingTop: space.x4, paddingBottom: space.x5 },
    who: { flexDirection: "row", alignItems: "center", gap: 10, height: 36, paddingLeft: 6, paddingRight: 10, borderRadius: radii.card, flexShrink: 1, minWidth: 0 },
    whoTouch: { height: 44, flexGrow: 1 },
    whoLine: { flexDirection: "row", alignItems: "baseline", gap: 6, minWidth: 0, flexShrink: 1 },
    whoStack: { minWidth: 0, flexShrink: 1 },
    hover: { backgroundColor: colors.surface3 },
    name: { color: colors.text, fontWeight: "600" },
    asks: { paddingLeft: space.x1 },
    muted: { color: colors.muted },
    tex: { flex: 1, minHeight: 0, width: "100%", maxWidth: 688, alignSelf: "center" },
    empty: { flex: 1 },
    centre: { flex: 1, justifyContent: "center" },
    hidden: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
  });
