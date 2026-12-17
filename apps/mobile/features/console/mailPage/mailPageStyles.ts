/** The Agent Mail page's styles, shared by its list, its rows and its tabs (`MailPage.tsx`, `MailRow.tsx`, `CommentRow.tsx`). */

import { StyleSheet } from "react-native";
import { pointerType, radii, space } from "../../design/tokens";
import type { Colors } from "../../design/theme";
import { MAIL_BAR } from "./MailThread";

/** One face per row: the picture at 36, as the mock draws it. */
export const ROW_FACE = 36;

export const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, flexDirection: "row", minHeight: 0 },
    pagePhone: { flexDirection: "column", gap: space.x2, paddingTop: space.x2 },
    column: { width: 360, flexShrink: 0, minHeight: 0, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line },
    bar: { height: MAIL_BAR, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingHorizontal: space.x4 },
    listHead: { justifyContent: "center", gap: space.x2 },
    emptyHead: { flexDirection: "row", alignItems: "center" },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.x4 },
    close: { paddingVertical: space.x1, paddingHorizontal: space.x2, borderRadius: radii.control },
    closeHover: { backgroundColor: colors.chrome },
    muted: { color: colors.muted },
    views: { flexDirection: "row", gap: space.x4 },
    viewsPhone: { paddingHorizontal: space.x4 },
    // Tabs underlined, not pills (the boards Dev2 approved, 2026-11-28).
    // A boxed field: 1px line, corner 10, the ground behind it, 36 tall on the desktop (rules.md "Fields").
    search: { flexDirection: "row", alignItems: "center", marginHorizontal: space.x4, marginTop: space.x3, marginBottom: space.x1, borderWidth: 1, borderColor: colors.line, borderRadius: radii.control, backgroundColor: colors.ground, paddingHorizontal: space.x3 },
    searchWide: { height: 36 },
    searchInput: { flex: 1, minWidth: 0, paddingVertical: space.x2, color: colors.text },
    searchClear: { paddingHorizontal: space.x1 },
    listScroll: { flex: 1 },
    // A phone's list ends above the floating search and compose keys, as a note's text does (`noteEditor/document.tsx`, 96).
    phoneListEnd: { paddingBottom: 96 },
    list: { paddingHorizontal: space.x4, paddingVertical: space.x2 },
    reading: { flex: 1, minWidth: 0 },
    group: { marginBottom: space.x2 },
    // A sentence-case label, muted, 600 (rules.md "Group labels").
    groupTitle: { color: colors.muted, fontWeight: "600", fontSize: pointerType.meta, textTransform: "none", letterSpacing: 0, marginTop: space.x2, marginBottom: space.x1 },
    // Flat rows with a hairline between them; a quiet surface when hovered or chosen.
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: 9, paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    rowFaces: { width: ROW_FACE, height: ROW_FACE },
    rowOn: { backgroundColor: colors.rowSelected },
    rowText: { gap: 2, minWidth: 0 },
    rowTop: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    // The board's pin sits against its title, not at the title-to-time gap.
    pin: { marginRight: -space.x1 },
    grow: { flexGrow: 1, flexShrink: 1 },
    // The row's time stays on one line; a long title gives way with an ellipsis (UI guide, 5: one line or an ellipsis).
    keep: { flexShrink: 0 },
    name: { fontWeight: "600" },
    // Unread: the title in bold, never a dot (rules.md "New").
    bold: { fontWeight: "700" },
    combinedWord: { color: colors.text },
    shrink: { flexShrink: 1, minWidth: 0 },
    keep: { flexShrink: 0 },
    // A muted count, plain words after the line it belongs to (rules.md "Counts").
    count: { color: colors.muted },
  });
