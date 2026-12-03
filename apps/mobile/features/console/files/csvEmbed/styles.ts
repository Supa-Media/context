/**
 * An embedded CSV (`./widget.ts`) and the long-table tip (`./tip.ts`).
 *
 * The heights here are `CSV_LAYOUT`'s (`./model.ts`): every row is one line
 * that never wraps, so the box the widget reserves before the file arrives is
 * the box the table fills. Change one and change the other.
 *
 * The scroller is the only thing that scrolls sideways. The root is held to
 * the measure with `contain: inline-size`: without it the table's own width
 * is the root's smallest width, the editor's content grows to fit it, and at
 * 390px the whole note scrolls sideways (measured: a 670px-wide box in a
 * 390px window). The first column is pinned with `position: sticky`, on its
 * own background so the cells passing under it are hidden rather than
 * showing through.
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
}
.cm-lp-csv-box {
  box-sizing: border-box;
  border: 1px solid var(--lp-line);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--lp-bg);
  font-variant-numeric: tabular-nums;
}
.cm-lp-csv-wait {
  color: var(--lp-muted);
  font-size: 0.86em;
}
.cm-lp-csv-wait { padding: 9px 12px; }
.cm-lp-csv-cap {
  box-sizing: border-box;
  height: 36px;
  flex: 0 0 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border-bottom: 1px solid var(--lp-line);
  font-size: 0.86em;
  white-space: nowrap;
  overflow: hidden;
}
.cm-lp-csv-name {
  font-weight: 600;
  color: var(--lp-heading);
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.cm-lp-csv-count { color: var(--lp-muted); flex: none; }
.cm-lp-csv-scroll {
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-x: contain;
}
.cm-lp-csv-table {
  border-collapse: separate;
  border-spacing: 0;
  font-size: 0.86em;
  line-height: 1;
}
.cm-lp-csv-table th, .cm-lp-csv-table td {
  box-sizing: border-box;
  height: 32px;
  max-width: 220px;
  padding: 0 12px;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  border-bottom: 1px solid var(--lp-line);
  background: var(--lp-bg);
}
.cm-lp-csv-table th {
  height: 33px;
  font-weight: 600;
  color: var(--lp-heading);
  border-bottom-color: var(--lp-line-strong);
}
.cm-lp-csv-table th:first-child, .cm-lp-csv-table td:first-child {
  position: sticky;
  left: 0;
  z-index: 1;
  border-right: 1px solid var(--lp-line);
}
.cm-lp-csv-foot {
  box-sizing: border-box;
  height: 40px;
  flex: 0 0 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 6px 0 12px;
  font-size: 0.86em;
  color: var(--lp-muted);
}
.cm-lp-csv-open {
  font: inherit;
  color: var(--lp-accent);
  background: none;
  border: 0;
  border-radius: 6px;
  padding: 0 8px;
  height: 32px;
  cursor: pointer;
  white-space: nowrap;
}
.cm-lp-csv-open:hover { background: var(--lp-code-bg); }
.cm-lp-csv-gap {
  display: block;
  padding: 10px 12px;
  color: var(--lp-muted);
  font-size: 0.9em;
  border-style: dashed;
}
.cm-lp-csv-gap .cm-lp-csv-open { margin-left: 8px; }
.cm-lp-table-tip {
  padding: 0 0 0.4em;
  font-size: 0.84em;
  color: var(--lp-muted);
}
.cm-lp-table-tip code {
  font-family: var(--lp-mono);
  font-size: 0.95em;
  white-space: nowrap;
}
`;
