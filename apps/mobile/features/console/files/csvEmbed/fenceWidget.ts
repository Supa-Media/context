/**
 * A ```csv fence drawn as a table: the same grid an embedded CSV file gets
 * (`csvGrid` in `./widget.ts`), from the rows the note holds, with a caption
 * under it that says how many rows there are and keeps the raw text one press
 * away: "Copy CSV" puts the fence's CSV on the clipboard, and "Show source"
 * puts the caret on the fence, which gives the Markdown back (the reveal rule).
 *
 * At most `CSV_EMBED_ROWS` rows are drawn, the last one faded when the fence
 * has more, so a long paste does not become a long page. A body this cannot
 * read as a table is drawn as the code it is.
 */

import { WidgetType, type EditorView } from "@codemirror/view";

import { csvPreview } from "../../../../../../packages/shared/src/csvEmbeds.cjs";
import { CSV_EMBED_ROWS, csvCount, csvEmbedHeight } from "./model";
import type { CsvFence } from "./fence";
import { icon } from "./icons";
import { csvGrid, el } from "./widget";

/** The caption names the fence the way its first line does. */
const CSV_FENCE_LABEL = "csv";

/** Put text on the clipboard: the async API where there is one, else the old selection trick. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText !== undefined) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection trick: a webview may refuse the async API.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.append(area);
    area.select();
    const done = document.execCommand("copy");
    area.remove();
    return done;
  } catch {
    return false;
  }
}

export class CsvFenceWidget extends WidgetType {
  constructor(private readonly fence: CsvFence) {
    super();
  }

  /* On the text and where it sits, so a keystroke elsewhere keeps the drawn table and its scroll. */
  eq(other: CsvFenceWidget): boolean {
    return other.fence.body === this.fence.body && other.fence.from === this.fence.from;
  }

  get estimatedHeight(): number {
    const lines = this.fence.body.split("\n").length;
    return csvEmbedHeight(Math.min(CSV_EMBED_ROWS, Math.max(0, lines - 1))) + 12;
  }

  /* Two elements, as `CsvEmbedWidget`: the root carries the spacing as padding, the box the height. */
  toDOM(view: EditorView): HTMLElement {
    const root = el("div", "cm-lp-csv cm-lp-csv-fence");
    const box = el("div", "cm-lp-csv-box");
    root.append(box);
    const preview = csvPreview(this.fence.body, CSV_EMBED_ROWS);
    if (preview.problem !== null || preview.columns.length === 0) {
      box.classList.add("cm-lp-csv-gap");
      box.append(el("pre", "cm-lp-csv-raw", this.fence.body));
      box.append(this.sourceLink(view));
      return root;
    }
    box.style.minHeight = `${csvEmbedHeight(preview.rows.length)}px`;
    const caption = el("div", "cm-lp-csv-cap");
    const count = csvCount(preview.rows.length, preview.rowCount);
    caption.append(
      icon("table"),
      el("span", "cm-lp-csv-path", CSV_FENCE_LABEL),
      el("span", "cm-lp-csv-count cm-lp-csv-wide", `· ${count.wide}`),
      el("span", "cm-lp-csv-count cm-lp-csv-narrow", `· ${count.narrow}`),
      this.copyButton(),
      this.sourceLink(view),
    );
    box.append(csvGrid(preview), caption);
    return root;
  }

  /* A press on a caption button or inside the scroller is the table's; anywhere else places the caret, and the fence shows its Markdown. */
  ignoreEvent(event: Event): boolean {
    const target = event.target as Element | null;
    return target?.closest?.(".cm-lp-csv-open, .cm-lp-csv-scroll") != null;
  }

  private copyButton(): HTMLButtonElement {
    const button = el("button", "cm-lp-csv-open cm-lp-csv-copy", "Copy CSV");
    button.type = "button";
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void copyText(this.fence.body).then((done) => {
        button.textContent = done ? "Copied" : "Copy failed";
        setTimeout(() => (button.textContent = "Copy CSV"), 1500);
      });
    });
    return button;
  }

  /** "Show source": the caret goes onto the fence, and the Markdown comes back. */
  private sourceLink(view: EditorView): HTMLButtonElement {
    const button = el("button", "cm-lp-csv-open cm-lp-csv-source", "Show source");
    button.type = "button";
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      view.dispatch({ selection: { anchor: this.fence.from } });
      view.focus();
    });
    return button;
  }
}

/**
 * Under a csv block showing its Markdown: the same caption, with "Show table" where "Show source" was. The way
 * back is one press, as the way in is (Dev's approved mock, 2026-12-11, screen 6); moving the caret out of the
 * fence still works too.
 */
export class CsvShowTableWidget extends WidgetType {
  constructor(private readonly fence: CsvFence) {
    super();
  }

  eq(other: CsvShowTableWidget): boolean {
    return other.fence.body === this.fence.body && other.fence.to === this.fence.to;
  }

  toDOM(view: EditorView): HTMLElement {
    const root = el("div", "cm-lp-csv cm-lp-csv-fence cm-lp-csv-back");
    const caption = el("div", "cm-lp-csv-cap");
    const preview = csvPreview(this.fence.body, 0);
    const count = csvCount(preview.rowCount, preview.rowCount);
    const button = el("button", "cm-lp-csv-open cm-lp-csv-source", "Show table");
    button.type = "button";
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const end = this.fence.to;
      const doc = view.state.doc;
      // Past the fence, onto the line after it: a caret at its last character is still in it.
      if (end >= doc.length) {
        view.dispatch({ changes: { from: end, insert: "\n" }, selection: { anchor: end + 1 } });
      } else {
        view.dispatch({ selection: { anchor: end + 1 } });
      }
      view.focus();
    });
    caption.append(
      icon("table"),
      el("span", "cm-lp-csv-path", CSV_FENCE_LABEL),
      el("span", "cm-lp-csv-count cm-lp-csv-wide", `· ${count.wide}`),
      el("span", "cm-lp-csv-count cm-lp-csv-narrow", `· ${count.narrow}`),
      button,
    );
    root.append(caption);
    return root;
  }

  ignoreEvent(event: Event): boolean {
    const target = event.target as Element | null;
    return target?.closest?.(".cm-lp-csv-open") != null;
  }
}
