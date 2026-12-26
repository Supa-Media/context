/**
 * The drawn table: the first rows of an embedded CSV, in the note, drawn as
 * the doc-collaboration ui-spec draws the sheet grid read-only (section 3,
 * "CSV embeds"): a 32px header strip with each column's type glyph, 34px rows
 * on hairlines in a rounded frame, and one caption under it naming the file
 * and the count, holding the only link, "Open full table ↗".
 *
 * Built for a phone first (390px wide): every cell shows all of its text,
 * wrapping inside a column capped at a readable width, so nothing hides behind
 * an ellipsis or a hover that a phone does not have. A one-line row is 34px,
 * and `csvEmbedHeight` is held before the file arrives as the table's floor, so
 * a table of short cells does not move the note under it. A table
 * wider than the measure scrolls sideways inside its own frame, never the
 * page, and its first column stays pinned, casting a shadow once scrolled.
 *
 * Never every row: `CSV_EMBED_ROWS` at most, the last one faded when the file
 * has more, and "Open full table" opens the file in the sheet view.
 *
 * A file that is not there, or that this reader cannot open, is a named gap
 * ("Embed not found: data/x.csv"), never an empty box.
 */

import { WidgetType, type EditorView } from "@codemirror/view";

import { csvPreview } from "../../../../../../packages/shared/src/csvEmbeds.cjs";
import type { ListHostRef } from "../listBlock/model";
import { displayText, TYPE_GLYPH, type ColumnType } from "../sheet/sheetModel";
import {
  CSV_EMBED_ROWS,
  CSV_LAYOUT,
  csvCount,
  csvEmbedHeight,
  csvGapText,
  isNumericColumn,
  type CsvEmbedRow,
  type CsvGap,
} from "./model";
import { icon } from "./icons";
import { typeMark } from "./typeMark";

/**
 * Rows last shown per file, so a table drawn again (a note reopened, the
 * caret passing over its line) reserves its own height and not the default.
 * Small and bounded: one number per file named in an embed.
 */
const shownRows = new Map<string, number>();
const SHOWN_LIMIT = 200;

function remember(path: string, rows: number): void {
  if (shownRows.size >= SHOWN_LIMIT && !shownRows.has(path)) shownRows.clear();
  shownRows.set(path, rows);
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class CsvEmbedWidget extends WidgetType {
  private readonly generation: number;

  constructor(
    private readonly row: CsvEmbedRow,
    private readonly host: ListHostRef | null,
  ) {
    super();
    this.generation = host?.generation ?? 0;
  }

  /* On the target and the host's generation, so a keystroke elsewhere keeps the drawn table and its scroll. */
  eq(other: CsvEmbedWidget): boolean {
    return other.row.target === this.row.target && other.row.path === this.row.path && other.generation === this.generation;
  }

  /** What CodeMirror assumes before the DOM is measured: the height the box reserves, and the root's padding. */
  get estimatedHeight(): number {
    return this.reserved() + CSV_LAYOUT.spacing;
  }

  private reserved(): number {
    return csvEmbedHeight(this.row.path === null ? 0 : (shownRows.get(this.row.path) ?? CSV_EMBED_ROWS));
  }

  /*
    Two elements: the root carries the spacing as padding, because CodeMirror
    measures a block widget without its margins (`blockWidgetMargins.test.ts`),
    and the box inside it (frame and caption) carries the reserved height.
  */
  toDOM(view: EditorView): HTMLElement {
    const root = el("div", "cm-lp-csv");
    const box = el("div", "cm-lp-csv-box");
    root.append(box);
    const { path, target } = this.row;
    const context = this.host?.current ?? null;
    if (path === null || context?.readBody === undefined) {
      this.drawGap(box, "missing");
      return root;
    }
    box.classList.add("cm-lp-csv-loading");
    box.style.height = `${this.reserved()}px`;
    box.append(el("div", "cm-lp-csv-wait", `Loading ${target}…`));
    void context
      .readBody(path)
      .then(
        (file) => {
          if (file === null) return this.drawGap(box, "missing");
          if (file.encrypted) return this.drawGap(box, "encrypted");
          this.drawTable(box, path, file.text);
        },
        () => this.drawGap(box, "unreadable"),
      )
      .finally(() => view.requestMeasure());
    return root;
  }

  /* A press on the link or inside the scroller is the table's; anywhere else places the caret, and the line shows its Markdown. */
  ignoreEvent(event: Event): boolean {
    const target = event.target as Element | null;
    return target?.closest?.(".cm-lp-csv-open, .cm-lp-csv-scroll") != null;
  }

  /** The named gap: a dashed box, a broken-file glyph, and the words with the path in mono. */
  private drawGap(box: HTMLElement, kind: CsvGap): void {
    box.replaceChildren();
    box.className = "cm-lp-csv-box cm-lp-csv-gap";
    box.style.height = "";
    box.style.minHeight = "";
    box.setAttribute("role", "note");
    const words = csvGapText(kind, this.row.target);
    const at = words.indexOf(this.row.target);
    const text = el("span", "cm-lp-csv-gap-text", words.slice(0, at));
    text.append(el("span", "cm-lp-csv-mono", this.row.target), words.slice(at + this.row.target.length));
    box.append(icon("gap"), text);
  }

  private drawTable(box: HTMLElement, path: string, text: string): void {
    const preview = csvPreview(text, CSV_EMBED_ROWS);
    if (preview.problem !== null) {
      this.drawGap(box, "unreadable");
      box.append(this.openLink(path));
      return;
    }
    if (preview.columns.length === 0) return this.drawGap(box, "empty");
    remember(path, preview.rows.length);
    box.replaceChildren();
    box.className = "cm-lp-csv-box";
    // A floor, not a height: a long cell wraps, so the drawn table can be taller than its row count says.
    box.style.height = "";
    box.style.minHeight = `${csvEmbedHeight(preview.rows.length)}px`;

    const frame = csvGrid(preview);

    const caption = el("div", "cm-lp-csv-cap");
    const count = csvCount(preview.rows.length, preview.rowCount);
    caption.append(
      icon("table"),
      el("span", "cm-lp-csv-path", path),
      el("span", "cm-lp-csv-count cm-lp-csv-wide", `· ${count.wide}`),
      el("span", "cm-lp-csv-count cm-lp-csv-narrow", `· ${count.narrow}`),
      this.openLink(path),
    );
    box.append(frame, caption);
  }

  /** "Open full table ↗": the caption's only link, to the file's sheet view. */
  private openLink(path: string): HTMLButtonElement {
    const button = el("button", "cm-lp-csv-open", "Open full table");
    button.type = "button";
    button.append(icon("arrow"));
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      this.host?.current?.open(path, event.metaKey || event.ctrlKey);
    });
    return button;
  }
}

/** What `csvPreview` returns for a readable table. */
export type CsvPreview = ReturnType<typeof csvPreview>;

/**
 * The drawn grid for a preview: header strip with type glyphs, the rows, the
 * last one faded when the table is cut, the first column pinned. Shared by an
 * embedded file (`CsvEmbedWidget`) and a ```csv fence (`./fenceWidget.ts`), so
 * both are one table to the eye.
 */
export function csvGrid(preview: CsvPreview): HTMLElement {
  const cut = preview.rows.length < preview.rowCount;
  const numeric = preview.columns.map((_, index) =>
    isNumericColumn(preview.types[index] ?? "text", preview.rows.map((cells) => cells[index] ?? "")),
  );

  const frame = el("div", "cm-lp-csv-grid");
  const scroll = el("div", "cm-lp-csv-scroll");
  const table = el("table", "cm-lp-csv-table");
  const head = el("tr", "");
  preview.columns.forEach((name, index) => {
    // Headings sit left over every column, as the sheet grid's do; only the figures under them align right.
    const cell = el("th", "");
    const glyph = TYPE_GLYPH[(preview.types[index] ?? "text") as ColumnType] ?? TYPE_GLYPH.text;
    const words = el("div", "cm-lp-csv-cell");
    words.append(typeMark(glyph), name);
    cell.append(words);
    head.append(cell);
  });
  const thead = el("thead", "");
  thead.append(head);
  const tbody = el("tbody", "");
  preview.rows.forEach((cells, rowIndex) => {
    const tr = el("tr", cut && rowIndex === preview.rows.length - 1 ? "cm-lp-csv-fade" : "");
    cells.forEach((value, index) => {
      // Every word is on the page: the cell wraps inside its column's width rather than ending in "…" behind a hover.
      const cell = el("td", numeric[index] ? "cm-lp-csv-n" : "");
      cell.append(el("div", "cm-lp-csv-cell", cellText((preview.types[index] ?? "text") as ColumnType, value)));
      tr.append(cell);
    });
    tbody.append(tr);
  });
  table.append(thead, tbody);
  scroll.append(table);
  // The pinned column casts its shadow only once something has passed under it; the right edge casts the same
  // shadow while columns are still out of sight past it, so a phone reader can tell the table goes on (N-H2).
  const edges = () => {
    frame.classList.toggle("cm-lp-csv-scrolled", scroll.scrollLeft > 0);
    frame.classList.toggle("cm-lp-csv-more", hiddenPastRight(scroll.scrollLeft, scroll.clientWidth, scroll.scrollWidth));
  };
  scroll.addEventListener("scroll", edges, { passive: true });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(edges).observe(scroll);
  frame.append(scroll);
  return frame;
}

/** Whether columns are still out of sight past a sideways scroller's right edge (a pixel of rounding is not a column). */
export function hiddenPastRight(scrollLeft: number, clientWidth: number, scrollWidth: number): boolean {
  return clientWidth > 0 && scrollLeft + clientWidth < scrollWidth - 1;
}

/** A cell as the sheet grid shows it: figures formatted for their type (`$12`), a checkbox as a box, ticked or not. */
export function cellText(type: ColumnType, value: string): string {
  if (type === "checkbox") return value.trim() === "true" ? "\u2611" : "\u2610";
  return displayText(type, value);
}
