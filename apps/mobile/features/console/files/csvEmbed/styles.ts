import { radii } from "../../../design/tokens/radii";
import { pointerType as typeScale } from "../../../design/tokens/typeScale";
/**
 * An embedded CSV (`./widget.ts`) and the long-table tip (`./tip.ts`), as the
 * doc-collaboration ui-spec draws them (section 3, "CSV embeds") from the
 * design tokens: no hex here, every colour an `--lp-*` the editor declares.
 *
 * The heights are `CSV_LAYOUT`'s (`./model.ts`): a 32px header, 34px rows and
 * a 27px caption, so the box the widget reserves before the file arrives is
 * the box a table of one-line cells fills. Change one and change the other.
 *
 * Every cell shows all of its text. A cell's words sit in `.cm-lp-csv-cell`,
 * a block capped at 320px (240px on a phone, 140px for the pinned column
 * there), and wrap inside it, so a long cell makes its row taller rather than
 * ending in "…" behind a hover title that spilled off-screen and that a phone
 * never had (Design/UI defect E-B1, Dec 4 2026). The cap is on an inner block
 * rather than on the cell because a table cell's own max-width is undefined
 * in CSS and Firefox ignores it.
 *
 * Only the table scrolls sideways. The root is held to the measure with
 * `contain: inline-size`: without it the table's own width is the root's
 * smallest width, the editor's content grows to fit it, and at 390px the
 * whole note scrolls sideways (measured: a 670px-wide box in a 390px window).
 * The frame is `fit-content` up to the measure, so a narrow CSV draws no
 * empty box. The first column is pinned on an opaque fill, and casts a 6px
 * shadow once something has scrolled under it.
 *
 * Spacing is the root's padding and never a margin: CodeMirror measures a
 * block widget without its margins (`blockWidgetMargins.test.ts`).
 */
export const csvEmbedStyles = `
.cm-lp-csv {
  box-sizing: border-box;
  padding: 6px 0;
  contain: inline-size;
  min-width: 0;
  font-family: var(--lp-body);
}
.cm-lp-csv-box {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: fit-content;
  max-width: 100%;
  min-width: 0;
}
.cm-lp-csv-loading {
  width: 100%;
  border: 1px solid var(--lp-line);
  border-radius: ${radii.card}px;
}
.cm-lp-csv-wait {
  padding: 9px 12px;
  color: var(--lp-soft);
  font-size: ${typeScale.ui}px;
}
.cm-lp-csv-grid {
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--lp-line);
  border-radius: ${radii.card}px;
  background: var(--lp-bg);
  overflow: hidden;
}
.cm-lp-csv-scroll {
  overflow-x: auto;
  overflow-y: hidden;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-x: contain;
}
.cm-lp-csv-table {
  border-collapse: separate;
  border-spacing: 0;
  font-size: ${typeScale.ui}px;
  line-height: 18px;
  color: var(--lp-heading);
  font-variant-numeric: tabular-nums;
}
.cm-lp-csv-table th, .cm-lp-csv-table td {
  box-sizing: border-box;
  /* A cell's height is its floor: one line of 18px in 8px above and below is the 34px row, and wrapped words grow it. */
  height: 34px;
  min-width: 128px;
  padding: 8px;
  text-align: left;
  vertical-align: top;
  border-right: 1px solid var(--lp-line);
  border-bottom: 1px solid var(--lp-line);
  background: var(--lp-bg);
}
.cm-lp-csv-cell {
  max-width: 320px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.cm-lp-csv-table th {
  height: 32px;
  padding: 7px 8px;
  font-weight: 500;
  color: var(--lp-muted);
  background: var(--lp-raised);
}
.cm-lp-csv-glyph {
  font-family: var(--lp-mono);
  font-size: ${typeScale.label}px;
  color: var(--lp-soft);
  margin-right: 6px;
}
.cm-lp-csv-table .cm-lp-csv-n { text-align: right; }
.cm-lp-csv-table tr:last-child td { border-bottom: 0; }
.cm-lp-csv-table th:last-child, .cm-lp-csv-table td:last-child { border-right: 0; }
.cm-lp-csv-table th:first-child, .cm-lp-csv-table td:first-child {
  position: sticky;
  left: 0;
  z-index: 1;
  min-width: 148px;
  text-align: left;
}
.cm-lp-csv-table td:first-child { font-weight: 600; }
.cm-lp-csv-scrolled .cm-lp-csv-table th:first-child,
.cm-lp-csv-scrolled .cm-lp-csv-table td:first-child,
.cm-lp-csv-more::after {
  box-shadow: 6px 0 8px -6px rgba(0, 0, 0, 0.18);
}
/*
  The right edge casts that same shadow while columns are still hidden past it (widget.ts \`hiddenPastRight\`), so a
  phone reader can tell the table goes on (Design/UI defect N-H2): a box just outside the edge, mirrored, so its
  shadow falls back over the last column shown. The grid clips the box and keeps the shadow.
*/
.cm-lp-csv-grid { position: relative; }
.cm-lp-csv-more::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  right: -40px;
  width: 40px;
  transform: scaleX(-1);
  z-index: 2;
  pointer-events: none;
}
.cm-lp-csv-fade td { color: var(--lp-soft); }
.cm-lp-csv-cap {
  box-sizing: border-box;
  height: 27px;
  flex: 0 0 27px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 2px 0;
  font-size: ${typeScale.meta}px;
  color: var(--lp-soft);
  white-space: nowrap;
  min-width: 0;
}
.cm-lp-csv-icon {
  display: inline-block;
  flex: none;
  width: 13px;
  height: 13px;
}
.cm-lp-csv-path {
  font-family: var(--lp-mono);
  font-size: ${typeScale.label}px;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.cm-lp-csv-count { flex: none; }
.cm-lp-csv-narrow { display: none; }
@media (max-width: 480px) {
  .cm-lp-csv-wide { display: none; }
  .cm-lp-csv-narrow { display: inline; }
  .cm-lp-csv-cap { font-size: ${typeScale.ui}px; }
  .cm-lp-csv-cap .cm-lp-csv-icon-table { display: none; }
  .cm-lp-csv-table { line-height: 20px; }
  .cm-lp-csv-table th, .cm-lp-csv-table td { min-width: 112px; font-size: ${typeScale.ui}px; padding-top: 7px; padding-bottom: 7px; }
  .cm-lp-csv-table th { padding-top: 6px; padding-bottom: 6px; }
  .cm-lp-csv-table th:first-child, .cm-lp-csv-table td:first-child { min-width: 120px; }
  /*
    On a phone each column takes its words' width up to the cap, and the table scrolls sideways under the pinned
    column, rather than squeezing every column into 390px and stacking a long cell one word to a line.
  */
  .cm-lp-csv-cell { width: max-content; max-width: 240px; }
  .cm-lp-csv-table th:first-child .cm-lp-csv-cell, .cm-lp-csv-table td:first-child .cm-lp-csv-cell { max-width: 140px; }
}
.cm-lp-csv-open {
  margin-left: auto;
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: inherit;
  font-weight: 600;
  color: var(--lp-accent-text);
  background: none;
  border: 0;
  padding: 0;
  cursor: pointer;
}
.cm-lp-csv-open:hover { text-decoration: underline; }
.cm-lp-csv-copy { margin-left: auto; }
.cm-lp-csv-copy + .cm-lp-csv-open { margin-left: 12px; }
.cm-lp-csv-raw {
  margin: 0;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  font-family: var(--lp-mono);
  font-size: ${typeScale.meta}px;
  color: var(--lp-muted);
}
.cm-lp-csv-gap {
  width: 100%;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border: 1px dashed var(--lp-line-strong);
  border-radius: ${radii.card}px;
  font-size: ${typeScale.ui}px;
  color: var(--lp-soft);
}
.cm-lp-csv-gap .cm-lp-csv-icon { width: 16px; height: 16px; color: var(--lp-chrome-muted); }
.cm-lp-csv-mono {
  font-family: var(--lp-mono);
  font-size: ${typeScale.meta}px;
  color: var(--lp-muted);
}
.cm-lp-table-tip {
  padding: 8px 0 6px;
  font-family: var(--lp-body);
}
.cm-lp-table-tip-line {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 6px 6px 10px;
  border: 1px solid var(--lp-hint-border);
  background: var(--lp-hint-wash);
  color: var(--lp-hint-text);
  border-radius: ${radii.sm}px;
  font-size: ${typeScale.meta}px;
  line-height: 1.4;
}
.cm-lp-table-tip-line .cm-lp-csv-icon { width: 14px; height: 14px; }
.cm-lp-table-tip-x {
  margin-left: auto;
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: ${radii.sm}px;
  border: 0;
  padding: 5px;
  display: grid;
  place-items: center;
  background: none;
  color: var(--lp-soft);
  cursor: pointer;
}
.cm-lp-table-tip-x .cm-lp-csv-icon { width: 12px; height: 12px; }
.cm-lp-table-tip-x:hover { background: var(--lp-hint-wash); }
/*
  An old Markdown table in the CSV view's look (forms cut A1, option 1): still the editable grid, framed as the CSV
  grid is, with 34px rows, the first column pinned on an opaque fill, and the caption under it. After the table
  rules in the cascade on purpose, so these win over the hairline-only reader grid.
*/
.cm-lp-grid-csv .cm-lp-grid-frame {
  border: 1px solid var(--lp-line);
  border-radius: ${radii.card}px;
  background: var(--lp-bg);
}
.cm-lp-grid-csv .cm-lp-grid-table { font-size: ${typeScale.ui}px; }
.cm-lp-grid-csv .cm-lp-grid-table th,
.cm-lp-grid-csv .cm-lp-grid-table td {
  height: 34px;
  padding: 0 8px;
  vertical-align: middle;
}
.cm-lp-grid-csv .cm-lp-grid-table [data-lp-column="0"] {
  position: sticky;
  left: 0;
  z-index: 1;
  background: var(--lp-bg);
}
.cm-lp-grid-csv .cm-lp-grid-table td[data-lp-column="0"] { font-weight: 600; }
.cm-lp-grid-cap { height: auto; padding: 6px 2px 0; }
`;
