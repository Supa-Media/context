import { StyleSheet } from "react-native";
import { fonts, layout, pointerType as t, radii, space, touchType } from "../../../design/tokens";
import type { Colors } from "../../../design/theme";

/** The property row's columns, named because the fields and the error line align to them. */
const PROPERTY_KEY = 112;
/** How far a value's hover tint and its field reach past the text, each side. */
const PROPERTY_INSET = 6;

/**
 * One stylesheet for the note surface and every piece of it, so the pieces
 * `NoteEditor` is drawn from share one `makeStyles` rather than each holding
 * a copy.
 */
export const makeStyles = (colors: Colors) => StyleSheet.create({
  wrap: { gap: 12, flex: 1, minHeight: 0 },
  /** A pointer layout's note, with room beside it for a routine's recent runs. */
  besideRow: { flex: 1, minHeight: 0, flexDirection: "row" },
  besideMain: { gap: 12, flex: 1, minHeight: 0, minWidth: 0 },
  /** The document runs to the edges; what padding there is belongs to it. */
  wrapCompact: { gap: 0 },

  /** The phone's scroll surface: full height, padded in its content. */
  scroll: { flex: 1, minHeight: 0 },

  /**
   * Obsidian's inline title.
   *
   * 28 on a 34 line box, measured off the reference at 440pt: the name sits a
   * clear step above the note's own `# Heading` without becoming a masthead,
   * and it is the first ink on the page rather than a caption over it. The
   * negative tracking is what a bold face at this size needs to stop reading as
   * spaced-out; the side margin is `noteMargin`, the one number every band
   * that lines up with the first character of the note shares.
   *
   * `marginBottom` rather than a gap on the parent: the next thing down is
   * either the Properties card or the editor, and both bring their own top
   * space — one number here is easier to reason about than a gap that applies
   * between every pair.
   */
  inlineTitle: {
    paddingHorizontal: layout.noteMargin,
    // The page's own 12 above. The editor under it brings another 12, which this takes back to the 8 a title keeps.
    marginTop: space.x3,
    marginBottom: -space.x1,
    fontFamily: fonts.reading,
    fontSize: touchType.noteTitle,
    lineHeight: 34,
    fontWeight: "600",
    letterSpacing: touchType.noteTitle * -0.015,
    color: colors.text,
  },

  /**
   * The same title on a pointer layout, where the editor scrolls itself and
   * this sits over it: set as the note's own `# H1` is (the reading face,
   * 30 at 600, `livePreview.ts`), so a note that has no heading and one that
   * has look like the same page. The side padding is the editor's gutter and
   * is added where it is drawn, because the column is centred and moves.
   */
  inlineTitlePointer: {
    // As the phone's: the page's 24 above, and the editor's own 24 taken back to 8 below.
    marginTop: space.x6,
    marginBottom: space.x2 - space.x6,
    fontFamily: fonts.reading,
    fontSize: t.noteTitle,
    lineHeight: 40,
    fontWeight: "600",
    letterSpacing: t.noteTitle * -0.015,
    color: colors.text,
  },

  /**
   * The Properties row and the editor under it, as one column.
   *
   * `flex: 1` with `minHeight: 0` so the editor keeps scrolling itself and the
   * row above it keeps its own height rather than being compressed out of
   * existence by a `flex: 1` sibling.
   */
  document: { flex: 1, minHeight: 0 },
  /** The trash line over a phone's title, where the path line would be (`trashed.tsx`). */
  trashedLine: { marginHorizontal: layout.noteMargin, marginTop: space.x4 },

  /** The note's properties as rows, between two hairlines (`Properties`). */
  propertyRows: {
    paddingVertical: space.x2,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  /** Add on the left, Show less on the right, on the last row. */
  propertyFoot: { flexDirection: "row", alignItems: "flex-start" },
  /**
   * One row: name, value. A fixed name column, so the values line up down the
   * rows whatever the names are. `flex-start` because a long value wraps and
   * the name stays on its first line.
   */
  property: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 6,
  },
  propertyTouch: { minHeight: layout.minTouchTarget, paddingVertical: 11 },
  propertyKey: {
    width: PROPERTY_KEY,
    flexGrow: 0,
    flexShrink: 0,
    paddingRight: space.x2,
    fontFamily: fonts.body,
    fontSize: t.ui,
    lineHeight: 20,
    color: colors.muted,
  },
  propertyValue: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    fontFamily: fonts.body,
    fontSize: t.ui,
    lineHeight: 20,
    color: colors.text,
  },
  /**
   * The value's box: invisible at rest, tinted on hover to say it can be
   * pressed. The negative margin pays for the padding, so the text sits on the
   * same column as a read-only value and nothing moves between the two.
   */
  propertyValueBox: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    marginHorizontal: -PROPERTY_INSET,
    paddingHorizontal: PROPERTY_INSET,
    borderRadius: radii.sm,
  },
  propertyValueHover: { backgroundColor: colors.surface3 },
  /**
   * A field in a row: the same type on the same line as at rest, so pressing a
   * value turns it into a field without anything moving.
   */
  propertyInput: {
    marginHorizontal: -PROPERTY_INSET,
    paddingHorizontal: PROPERTY_INSET,
    paddingVertical: 0,
    minHeight: 20,
    borderRadius: radii.sm,
    fontFamily: fonts.body,
    outlineStyle: "none" as never,
  },
  /**
   * The field with the caret: the hover's tint, so the box does not change
   * colour under the pointer, and a hairline to say it is now a field.
   *
   * Not the accent ring a dialog's field wears. Those are the one thing on
   * screen; this is a line of metadata above somebody's note, and a petrol box
   * the width of the card made the property louder than the note. The
   * explorer's filter is the precedent: an inline field on chrome gets a
   * neutral box and the caret does the rest.
   */
  propertyInputActive: {
    backgroundColor: colors.surface3,
    boxShadow: `0 0 0 1px ${colors.lineStrong}`,
  },
  /**
   * The new property's name, in the key column: its text starts where a key's
   * does and its box stops where the column does, so the value beside it
   * starts on the value column like every row above.
   */
  propertyKeyInput: {
    width: PROPERTY_KEY + PROPERTY_INSET,
    marginRight: 0,
    paddingRight: 0,
    color: colors.text,
  },
  propertyRemove: {
    width: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.sm,
  },
  propertyRemoveHover: { backgroundColor: colors.surface3 },
  /** Kept in the layout so a value does not re-wrap when the × appears. */
  propertyRemoveHidden: { opacity: 0, pointerEvents: "none" },
  propertyAddRow: { borderRadius: radii.sm, marginRight: "auto" },
  propertyAdding: { flex: 1, minWidth: 0 },
  propertyLess: { borderRadius: radii.sm, marginLeft: "auto" },
  propertyAddLabel: { fontFamily: fonts.body, fontSize: t.ui, lineHeight: 20, color: colors.muted },
  /** On the key column, where the text it is about starts. */
  propertyError: {
    marginTop: 2,
    marginBottom: space.x1,
    paddingLeft: PROPERTY_KEY,
    color: colors.critText,
  },

  statusRow: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  /**
   * The last line of the document, not a strip under it.
   *
   * It used to carry `colors.surface`, and that fill was load-bearing while
   * this was pinned below a `flex: 1` editor that clipped: without it the row
   * sat against a line of text cut off mid-height and the two read as one thing
   * overlapping. Nothing clips now — the whole note is one scroller and this
   * scrolls inside it — so a painted band here would be the bar this is
   * deliberately not.
   *
   * `noteMargin` because it lines up with the first character of the note,
   * like every other band that has to.
   */
  statusRowCompact: {
    paddingHorizontal: layout.noteMargin,
    paddingTop: space.x4,
    paddingBottom: space.x2,
  },
  /** A pointer layout's side padding is the note's own gutter, added where it is drawn, because the column is centred and moves. */
  statusRowPointer: { paddingBottom: space.x2 },
  status: { flexGrow: 1, flexShrink: 1 },

  conflict: {
    gap: 10,
  },
  conflictText: { color: colors.warnText },
  conflictActions: { flexDirection: "row", gap: 10 },

  /** A starter note's plain line (SUPA-205): muted words, no pill or dot. */
  // The starter note's line, as the details line it stands in for (`chips/PropertyChips.tsx`). The link wraps whole.
  starterLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  starterLineFollowed: { paddingBottom: space.x1 },
  starterLineText: { fontSize: t.ui, lineHeight: 20, color: colors.muted },
  // 44 tall to a thumb, and no taller on the page.
  starterLineLink: { fontSize: t.ui, lineHeight: 20, paddingVertical: 12, marginVertical: -12 },
  // The Ask Tex starter's one button, under its first paragraph, at the text's own start.
  starterAsk: { flexDirection: "row", paddingTop: space.x3, paddingBottom: space.x2 },
  notice: {
  },
  noticeStrong: { color: colors.hintStrong, fontFamily: fonts.mono },
});

export type NoteEditorStyles = ReturnType<typeof makeStyles>;
