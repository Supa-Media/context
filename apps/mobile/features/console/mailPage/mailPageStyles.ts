/** The Agent Mail page's styles, shared by its list, its rows and its tabs (`MailPage.tsx`, `MailRow.tsx`, `CommentRow.tsx`). */

import { StyleSheet } from "react-native";
import { pointerType, radii, space, touchType } from "../../design/tokens";
import type { Colors } from "../../design/theme";
import { MAIL_BAR } from "./MailThread";

export const ROW_FACE = 36;
export const ROW_FACE_SECOND = 18;

export const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, flexDirection: "row", minHeight: 0 },
    pagePhone: { flexDirection: "column", gap: space.x2, paddingTop: space.x2 },
    column: { width: 360, flexShrink: 0, minHeight: 0, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line },
    bar: { height: MAIL_BAR, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingHorizontal: space.x4 },
    listHead: { justifyContent: "center", gap: space.x2 },
    emptyHead: { flexDirection: "row", alignItems: "center" },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.x4 },
    phoneTitle: { fontSize: touchType.title },
    close: { paddingVertical: space.x1, paddingHorizontal: space.x2, borderRadius: radii.control },
    closeHover: { backgroundColor: colors.chrome },
    muted: { color: colors.muted },
    views: { flexDirection: "row", gap: space.x4 },
    viewsPhone: { paddingHorizontal: space.x4 },
    // Tabs underlined, not pills (the boards Dev2 approved, 2026-11-28).
    view: { flexDirection: "row", alignItems: "center", gap: space.x1, paddingVertical: space.x1, borderBottomWidth: 2, borderBottomColor: "transparent" },
    viewOn: { borderBottomColor: colors.text },
    viewWordOn: { color: colors.text, fontWeight: "700" },
    search: { flexDirection: "row", alignItems: "center", marginHorizontal: space.x4, marginTop: space.x3, marginBottom: space.x1, borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, backgroundColor: colors.cardSurface, paddingHorizontal: space.x3 },
    searchInput: { flex: 1, minWidth: 0, paddingVertical: space.x2, color: colors.text },
    searchClear: { paddingHorizontal: space.x1 },
    chip: { alignSelf: "flex-start", marginTop: 4, paddingHorizontal: space.x2, paddingVertical: 1, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line },
    chipWord: { color: colors.muted, fontWeight: "600" },
    listScroll: { flex: 1 },
    list: { paddingHorizontal: space.x4, paddingVertical: space.x2, gap: 2 },
    reading: { flex: 1, minWidth: 0 },
    group: { gap: 2, marginBottom: space.x2 },
    groupTitle: { color: colors.muted, textTransform: "uppercase", letterSpacing: 0.4, fontSize: pointerType.meta, marginVertical: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x2, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    rowFaces: { width: ROW_FACE, height: ROW_FACE },
    rowFaceSecond: { position: "absolute", right: -4, bottom: -4, borderRadius: radii.pill, borderWidth: 2, borderColor: colors.ground },
    rowOn: { backgroundColor: colors.rowSelected },
    rowText: { gap: 2, minWidth: 0 },
    rowTop: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    // The board's pin sits against its title, not at the title-to-time gap.
    pin: { marginRight: -space.x1 },
    grow: { flexGrow: 1, flexShrink: 1 },
    name: { fontWeight: "600" },
    combinedWord: { color: colors.accentText },
    newDot: { width: 8, height: 8, borderRadius: 4 },
    waitLine: { flexDirection: "row", alignItems: "center", minWidth: 0, gap: space.x1 },
    waitDot: { width: 6, height: 6, borderRadius: 3, marginRight: 2 },
    shrink: { flexShrink: 1, minWidth: 0 },
    keep: { flexShrink: 0 },
    waitWord: { color: colors.warnText },
    waitCount: { color: colors.warnText, fontWeight: "600" },
  });

