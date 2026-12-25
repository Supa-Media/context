import { radii } from "../../../../design/tokens/radii";
import { motion } from "../../../../design/tokens/motion";
import { pointerType as typeScale } from "../../../../design/tokens/typeScale";
/**
 * A pipe table as the page draws it (Quiet, approved by the owner 2026-12-22):
 * the full width of the column, a small muted header over one stronger rule,
 * hairlines between rows, and no box.
 *
 * The controls take no room of their own at rest. The handles hang in the
 * margin and in the gap above, and "+ row", "+ col" and Copy CSV sit in the gap
 * below, drawn while the table is pointed at or being edited.
 *
 * On a phone a row is a short list: its first cell, then every other cell
 * beside its column's name. Nothing scrolls sideways. The header row is not
 * drawn there, so a column is renamed through "Edit as text" in the table's menu.
 *
 * Follows the table rules in the cascade on purpose, so these win over them.
 * Spacing is padding, never a margin above or below (`blockWidgetMargins.test.ts`).
 */
export const plainTableStyles = `
/* The room the column handles take, so the table does not move when writing is switched on. */
.cm-lp-grid-plain { --grid-gutter: 20px; padding: 12px 0 0; }
.cm-lp-grid-plain.cm-lp-grid-live { padding-top: 0; }
.cm-lp-grid-plain .cm-lp-grid-frame { display: block; }
.cm-lp-grid-plain .cm-lp-grid-table { width: 100%; font-size: inherit; line-height: 1.5; }
.cm-lp-grid-plain .cm-lp-grid-table th[data-lp-row] {
  padding: 0 16px 8px 0;
  font-family: var(--lp-ui);
  font-size: ${typeScale.meta}px;
  line-height: 18px;
  color: var(--lp-soft);
  vertical-align: bottom;
}
.cm-lp-grid-plain .cm-lp-grid-table td[data-lp-row] {
  padding: 8px 16px 8px 0;
  border-top: 0;
  border-bottom: 1px solid var(--lp-line);
  overflow-wrap: break-word;
}
.cm-lp-grid-plain .cm-lp-grid-table [data-lp-row].cm-lp-grid-last { padding-right: 0; }
/* Short values sit in narrow columns, so the first column has the room its words need. */
@media (min-width: 481px) { .cm-lp-grid-short .cm-lp-grid-table [data-lp-row]:not([data-lp-column="0"]) { width: 112px; } }
/* A table wider than the column scrolls inside it, under its first column. */
.cm-lp-grid-plain .cm-lp-grid-table [data-lp-column="0"] { position: sticky; left: 0; z-index: 1; background: var(--lp-bg); }
/*
  While columns are still hidden past the right edge, that edge casts a soft shadow, so a reader can tell the table
  goes on (as a CSV block's does, Design/UI defect N-H2). Drawn without script: the shadow is pinned to the box, and a
  strip of the page's own colour at the table's far end covers it once that end is scrolled into view.
*/
@media (min-width: 481px) {
  .cm-lp-grid-plain {
    background:
      linear-gradient(var(--lp-bg), var(--lp-bg)) right center / 24px 100% no-repeat local,
      linear-gradient(to left, var(--lp-line-strong), transparent) right center / 14px 100% no-repeat scroll;
  }
}
.cm-lp-grid-plain .cm-lp-grid-gutter, .cm-lp-grid-plain .cm-lp-grid-corner {
  width: var(--grid-gutter);
  min-width: var(--grid-gutter);
  max-width: var(--grid-gutter);
}
.cm-lp-grid-plain .cm-lp-grid-strip th { height: 12px; line-height: 12px; font-size: ${typeScale.label}px; }
.cm-lp-grid-plain .cm-lp-grid-handle { font-size: ${typeScale.label}px; padding: 0 2px; }
.cm-lp-grid-plain .cm-lp-grid-cap, .cm-lp-grid-plain .cm-lp-grid-controls {
  height: 16px;
  font-family: var(--lp-ui);
  font-size: ${typeScale.meta}px;
  line-height: 16px;
  opacity: 0;
  transition: opacity ${motion.quickMs}ms ${motion.ease};
}
.cm-lp-grid-plain .cm-lp-grid-cap { padding: 0; }
.cm-lp-grid-plain .cm-lp-grid-cap > :not(button) { display: none; }
.cm-lp-grid-plain .cm-lp-csv-open { color: var(--lp-soft); font-weight: 400; }
.cm-lp-grid-plain .cm-lp-grid-controls { top: 100%; left: var(--grid-gutter); gap: 12px; }
.cm-lp-grid-plain .cm-lp-grid-add { padding: 0; border: 0; background: none; font: inherit; color: var(--lp-soft); }
.cm-lp-grid-plain .cm-lp-grid-add:hover, .cm-lp-grid-plain .cm-lp-csv-open:hover { color: var(--lp-heading); text-decoration: none; }
.cm-lp-grid-plain:hover .cm-lp-grid-cap, .cm-lp-grid-plain:focus-within .cm-lp-grid-cap,
.cm-lp-grid-plain:hover .cm-lp-grid-controls, .cm-lp-grid-plain:focus-within .cm-lp-grid-controls {
  opacity: 1;
  pointer-events: auto;
}
.cm-lp-grid-plain .cm-lp-grid-cell:focus { border-radius: ${radii.xs}px; }
/* With a pointer, the row handles hang in the page's margin and the table lines up with the text. */
@media (pointer: fine) and (min-width: 481px) {
  .cm-lp-grid-plain.cm-lp-grid-live { margin-left: calc(-1 * var(--grid-gutter)); }
}
@media (max-width: 480px) {
  .cm-lp-grid-plain { padding-top: 0; }
  .cm-lp-grid-plain .cm-lp-grid-table, .cm-lp-grid-plain tbody, .cm-lp-grid-plain thead { display: block; }
  .cm-lp-grid-plain thead tr { display: none; }
  .cm-lp-grid-plain tbody tr { display: block; position: relative; padding: 10px 0; border-bottom: 1px solid var(--lp-line); }
  /*
    A cell is one block of text, its column's name hung in the room on its left. Not a flex row: that made every bold,
    code or plain run in the cell a column of its own, each squeezed to a letter or two ("F / il / l", Dec 24).
  */
  .cm-lp-grid-plain .cm-lp-grid-table td[data-lp-row] {
    display: block;
    position: static;
    width: auto;
    padding: 1px 0;
    border: 0;
    text-align: left;
    /* A row is a list here and its line is the phone's width, so a word too long for it breaks rather than the page scrolling. */
    overflow-wrap: anywhere;
  }
  .cm-lp-grid-plain .cm-lp-grid-table td[data-lp-row].cm-lp-grid-prose { min-width: 0; }
  .cm-lp-grid-plain .cm-lp-grid-table td[data-lp-column="0"] { font-weight: 600; padding-right: 44px; }
  .cm-lp-grid-plain .cm-lp-grid-table td[data-lp-row]:not([data-lp-column="0"]) { padding-top: 4px; }
  .cm-lp-grid-plain .cm-lp-grid-table td[data-lp-row]:not([data-lp-column="0"])::before {
    /* The label sits on its own line above the value, in the flow: a long heading wraps inside the card and pushes the value down, never over it (Dec 24, 390 px). */
    content: attr(data-lp-label);
    display: block;
    font-family: var(--lp-ui);
    font-weight: 400;
    font-size: ${typeScale.ui}px;
    line-height: 18px;
    color: var(--lp-soft);
    overflow-wrap: anywhere;
  }
  /* A labelled cell already has a line, so the one kept for an empty cell about to be typed in (tables.ts) is not added. */
  .cm-lp-grid-plain.cm-lp-grid-soon .cm-lp-grid-table td[data-lp-row]:not([data-lp-column="0"]).cm-lp-grid-empty::after { content: ""; }
  /* The handles: the row's at its top right, the table's on the line under it. */
  .cm-lp-grid-plain tbody .cm-lp-grid-gutter { display: block; position: absolute; top: 0; right: 0; width: 44px; max-width: none; height: 44px; }
  .cm-lp-grid-plain .cm-lp-grid-handle { width: 44px; height: 44px; font-size: ${typeScale.lede}px; }
  .cm-lp-grid-plain.cm-lp-grid-live thead, .cm-lp-grid-plain thead .cm-lp-grid-strip { display: block; }
  .cm-lp-grid-plain thead .cm-lp-grid-strip { position: relative; height: 0; }
  .cm-lp-grid-plain .cm-lp-grid-strip .cm-lp-grid-colslot { display: none; }
  .cm-lp-grid-plain .cm-lp-grid-strip .cm-lp-grid-corner { position: absolute; z-index: 2; display: block; top: -32px; right: 0; width: 44px; max-width: none; height: 44px; }
  .cm-lp-grid-plain .cm-lp-grid-controls { left: 0; }
  .cm-lp-grid-plain .cm-lp-grid-cap, .cm-lp-grid-plain .cm-lp-grid-controls { font-size: ${typeScale.ui}px; }
}
`;
