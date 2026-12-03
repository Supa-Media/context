/**
 * The drawn table: the first rows of an embedded CSV, in the note.
 *
 * Built for a phone first (390px wide): the rows never wrap, so the table is
 * exactly as tall as its row count says (`csvEmbedHeight`) and that height is
 * held before the file arrives, so the note under it does not jump. A table
 * wider than the measure scrolls sideways inside its own box, never the page,
 * and its first column stays pinned while it does, so a row keeps its name.
 *
 * Never every row: `CSV_EMBED_ROWS` at most, and "Open full table" opens the
 * file in the sheet view, which is where a table is edited.
 *
 * A file that is not there, or that this reader cannot open, is a named gap
 * ("Embed not found: data/x.csv"), never an empty box.
 */

import { WidgetType, type EditorView } from "@codemirror/view";

import { csvPreview } from "../../../../../../packages/shared/src/csvEmbeds.cjs";
import type { ListHostRef } from "../listBlock/model";
import { CSV_EMBED_ROWS, CSV_LAYOUT, csvEmbedHeight, csvGapText, type CsvEmbedRow, type CsvGap } from "./model";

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

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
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
    and the bordered box inside it carries the reserved height.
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

  /* A press on the button or inside the scroller is the table's; anywhere else places the caret, and the line shows its Markdown. */
  ignoreEvent(event: Event): boolean {
    const target = event.target as Element | null;
    return target?.closest?.(".cm-lp-csv-open, .cm-lp-csv-scroll") != null;
  }

  private drawGap(box: HTMLElement, kind: CsvGap): void {
    box.replaceChildren();
    box.className = "cm-lp-csv-box cm-lp-csv-gap";
    box.style.height = "";
    box.setAttribute("role", "note");
    box.textContent = csvGapText(kind, this.row.target);
  }

  private drawTable(box: HTMLElement, path: string, text: string): void {
    const preview = csvPreview(text, CSV_EMBED_ROWS);
    if (preview.problem !== null) {
      this.drawGap(box, "unreadable");
      box.append(this.openButton(path));
      return;
    }
    if (preview.columns.length === 0) return this.drawGap(box, "empty");
    remember(path, preview.rows.length);
    box.replaceChildren();
    box.className = "cm-lp-csv-box";
    box.style.height = `${csvEmbedHeight(preview.rows.length)}px`;

    const caption = el("div", "cm-lp-csv-cap");
    caption.append(el("span", "cm-lp-csv-name", path.slice(path.lastIndexOf("/") + 1)));
    caption.append(el("span", "cm-lp-csv-count", `${preview.rowCount} row${preview.rowCount === 1 ? "" : "s"}`));
    box.append(caption);

    const scroll = el("div", "cm-lp-csv-scroll");
    const table = el("table", "cm-lp-csv-table");
    const head = el("tr", "");
    for (const name of preview.columns) {
      const cell = el("th", "", name);
      cell.title = name;
      head.append(cell);
    }
    const thead = el("thead", "");
    thead.append(head);
    const tbody = el("tbody", "");
    for (const cells of preview.rows) {
      const tr = el("tr", "");
      for (const value of cells) {
        const cell = el("td", "", value);
        if (value.length > 24) cell.title = value;
        tr.append(cell);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);
    scroll.append(table);
    box.append(scroll);

    const foot = el("div", "cm-lp-csv-foot");
    const shown = preview.rows.length < preview.rowCount ? `First ${preview.rows.length} of ${preview.rowCount} rows` : "";
    foot.append(el("span", "cm-lp-csv-more", shown), this.openButton(path));
    box.append(foot);
  }

  private openButton(path: string): HTMLButtonElement {
    const button = el("button", "cm-lp-csv-open", "Open full table");
    button.type = "button";
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      this.host?.current?.open(path, event.metaKey || event.ctrlKey);
    });
    return button;
  }
}
