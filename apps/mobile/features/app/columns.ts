import { layout } from "../design/tokens";

/** The column a page of rows is drawn in (a folder, activity), in points. Wider than a note's. */
export const pageColumnWidth = layout.pageMeasureEm * layout.noteFontSize;

/**
 * How wide a note's column is — the reading measure, in points.
 *
 * `layout.readingMeasureEm` is a multiple of the note's type size rather than
 * a width (see that token for why), so this is the one place that multiplies
 * the two out. A page of rows has its own (`pageColumnWidth`).
 *
 * Read it with `alignSelf: "center"` and `width: "100%"`, which is the same
 * centring `noteGutterFor` describes in CSS: at a width narrower than this the
 * `maxWidth` cannot bind and the surface's own padding governs, exactly as the
 * editor's `max(0, …)` floors at its gutter.
 */
export const noteColumnWidth = layout.readingMeasureEm * layout.noteFontSize;

/**
 * Where the note's first character is, measured from the left of its region.
 *
 * The note is a centred column: `LiveEditor.web.tsx` gives its scroller
 * `layout.notePadX` either side and cuts `layout.readingMeasureEm` of measure
 * out of what is left with `padding-inline: max(0, (100% - 40em) / 2)`. So the
 * first character sits at the gutter plus half of whatever the measure did not
 * use, and it is that number — not the region's own edge — that anything
 * drawn *above* the note has to line up with.
 *
 * **One function because there are two callers and they must not drift**, the
 * same rule `floatingGapFor` is stated under. The editor spends it in CSS
 * against its own box; the breadcrumb spends it as `paddingLeft` against the
 * region it was measured from. Two copies of this sum is how a header ends up
 * four points off the text under it at one width and level at another.
 *
 * At a width where the measure cannot bind — a phone, a narrow split — the
 * `max` floors at the gutter, which is exactly what the CSS does.
 */
export function noteGutterFor(width: number): number {
  return gutterFor(width, noteColumnWidth, layout.notePadX);
}

/** The same sum for a page of rows: where a folder's name starts, and the path over it. */
export function pageGutterFor(width: number): number {
  return gutterFor(width, pageColumnWidth, layout.pagePadX);
}

function gutterFor(width: number, column: number, pad: number): number {
  return pad + Math.max(0, (width - pad * 2 - column) / 2);
}
