import { StyleSheet } from "react-native";
import { layout, space } from "../../../design/tokens";
import { noteColumnWidth, pageColumnWidth } from "../../../app/frame";
import type { Colors } from "../../../design/theme";

/** Shared by every part of the Browse pane, so they all draw from one sheet of styles. */
export const makeStyles = (colors: Colors) => StyleSheet.create({
  /** The editor region: chrome on its top edge, the document filling the rest. */
  /**
   * One colour for every page here, a note, a folder or neither, so going from one to the other never changes the
   * ground (Dev, 2026-12-22: "lets make them the same"). The map and mail pages paint their own over it.
   */
  region: { flex: 1, minHeight: 0, backgroundColor: colors.noteSheet },
  /**
   * The breadcrumb takes the room it needs; Share sits at the end of the line.
   *
   * **The row reserves its own height, and that is the whole fix for an
   * overlap that looked like a stacking bug.** Share was drawing on top of the
   * note's name, and the cause was not z-index: this row had no vertical
   * padding, `Breadcrumb.barCompact` zeroed its own `paddingTop`, and `Button`
   * brings `paddingVertical: 6`. So the row's height was the crumb's line box —
   * shorter than the button inside it — and the button overflowed in both
   * directions onto whatever was drawn next. A row that is at least as tall as
   * the tallest thing in it cannot overlap anything.
   *
   * `minHeight` rather than a fixed height: the crumb is one line today and a
   * longer context name is one word from being two.
   */
  noteHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.x2,
    minHeight: layout.minTouchTarget,
    /*
      Share does not sit on the edge of the window.

      This padding used to be here as `noteHeadCompact`, applied by
      `compact && styles.noteHeadCompact` — on a row whose only render site is
      gated on `!compact`. So the one density that draws it got none, and
      Share's 30pt target ended flush against the region's trailing edge with
      the glyph's own 6pt inset the only air around it. The owner's report was
      that it sits "a little too close to the edge", which is the condition the
      dead style was written to prevent.

      The row still keeps its actions at the trailing edge — that is the design,
      and the header above says so — so this is a gutter rather than a move
      inwards. `space.x2` and not `layout.readingMargin`: the crumb's reading
      gutter is the note's left margin and pulling Share in by the same 25pt
      would read as the actions having left the edge.
    */
    paddingRight: space.x2,
  },
  /**
   * The breadcrumb yields first.
   *
   * `flexShrink: 1` with `minWidth: 0` is what lets the path ellipsise. The
   * actions beside it never give: React Native's `flexShrink` defaults to `0`,
   * so a `FrameIconButton` holds its target while the path ellipsises around
   * it. They used to carry `flexShrink: 0` explicitly because they were word
   * buttons, and a long path squeezed "Share…" to "Sha…" — a control nobody
   * presses on the theory that it might do something else. A glyph cannot be
   * truncated into a different glyph, so that failure went with the words
   * rather than being guarded against.
   */
  crumb: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  body: { flex: 1, minHeight: 0, padding: space.x4 },
  /** A written note: its editor brings the page's own padding (`liveEditorWeb/stylesheet.ts`). */
  bodyFlush: { flex: 1, minHeight: 0 },
  /**
   * The pointer layout's page scroller, and its content.
   *
   * `body`'s padding without `body`: the box fills the region and the padding
   * goes on what scrolls inside it, so the scrollbar rides the edge of the pane
   * rather than being inset 16pt from it. `flexGrow: 1` rather than `flex: 1`,
   * because a flex child of a content container has nothing to fill — the same
   * distinction `bodyCompact` records — and what is wanted here is a floor, not
   * a cap: the page is at least the region tall and longer when its content is.
   */
  page: { flex: 1, minHeight: 0 },
  fill: { flex: 1, minHeight: 0 },
  pageContent: { flexGrow: 1, padding: space.x4 },
  /**
   * The phone's page scroller: full-bleed, with the chrome paid for in content
   * padding at the call site rather than in a shorter viewport here.
   */
  /**
   * The listing's scroller, and its ground.
   *
   * `noteSheet`, the note's own colour, so a folder and the note opened from it
   * are one page (Dev, 2026-12-22). It was `chromeSurface` while the rows sat
   * on a card; they have been flat since Dec 9 (ui-guide 4).
   *
   * On the scroller rather than on `FolderView`'s own container, which was
   * where it went first: that view sits inside this scroller's content, which
   * does not stretch its children, so the ground stopped where the rows did and
   * left a visible seam across the middle of the screen with the page surface
   * below it. Measured in a browser — nothing in the suite can see a band that
   * ends early.
   */
  scroll: { flex: 1, minHeight: 0, backgroundColor: colors.noteSheet },
  /**
   * The phone's status-bar band above that scroller, in the scroller's own
   * colour. Unpainted, it showed the frame's ground: a white forehead over a
   * cream page on every iPhone (owner, 2026-10-15).
   */
  statusBand: { backgroundColor: colors.noteSheet },
  /** Both on the phone's Projects, which stands on the ground as its other tabs do. */
  onGround: { backgroundColor: colors.ground },
  /**
   * No padding, and no `flex: 1`.
   *
   * The document runs to the edges of the glass and what padding there is
   * belongs to it. `flex` is gone because this now sits inside a scroller's
   * content, where a flex child of a `contentContainer` has nothing to fill and
   * would collapse a folder listing to nothing.
   */
  bodyCompact: { padding: 0 },
  /** The phone's Notes, in a scroller whose content is at least the screen tall, so `PhoneNotes` can fill it. */
  bodyGrows: { flexGrow: 1 },

  notices: { paddingHorizontal: space.x4, paddingTop: space.x3, gap: space.x2 },
  noticesCompact: { paddingHorizontal: layout.readingMargin, paddingTop: space.x2 },
  /** Over a written note: down the note's own column, so a line about it starts where its words do. */
  noticesNote: { alignSelf: "center", width: "100%", maxWidth: noteColumnWidth + layout.notePadX * 2, paddingHorizontal: layout.notePadX },
  /** Over a folder's page: down that page's column (`documentMargin.column` in `pageContent`), which is wider. */
  noticesFolder: { alignSelf: "center", width: "100%", maxWidth: pageColumnWidth + layout.pagePadX * 2, paddingHorizontal: layout.pagePadX },
  notice: {
    gap: 10,
  },
  noticeWarn: {},
  /** One folder of the main folders band: its icon, then its words. */
  noticeLine: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 24 },
  moveWords: { alignSelf: "center" },
  noticeWarnText: { color: colors.warnText },
  dismiss: { alignSelf: "flex-start" },
  /**
   * Two buttons under a notice rather than one.
   *
   * `dismiss`'s `alignSelf` does the same job for a single control; a row
   * needs to wrap instead, because "Update Context storage" beside "Not now"
   * is wider than a 390pt phone's notice at its own padding.
   */
  noticeActions: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
  /**
   * A move's line: the sentence and its controls on one row, wrapping under it
   * on a phone. A move notice is a status line, not a card, so its controls
   * are links beside the text rather than buttons stacked below it.
   */
  noticeInline: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.x3,
    rowGap: space.x1,
  },

  empty: { padding: space.x6, gap: space.x2, maxWidth: 520 },
  emptyLine: { marginTop: 2 },
});
