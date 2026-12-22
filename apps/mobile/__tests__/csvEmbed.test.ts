/**
 * @jest-environment jsdom
 */
/**
 * A CSV EMBEDDED IN A NOTE IS DRAWN AS ITS FIRST ROWS; A LONG MARKDOWN TABLE GETS A TIP.
 *
 * What is pinned here, without a browser:
 *
 *  - which lines are a table: a line that is one `![[….csv]]` and nothing
 *    else; not one in code, not one in a sentence, not a half-typed one, and
 *    never an image row;
 *  - an unclosed embed or fence does not swallow the page: the lines after it
 *    are read as they always were;
 *  - the caret on the line gives the Markdown back;
 *  - the drawn table: at most 20 rows, "Open full table" opening the file,
 *    the height held before the file arrives, and a missing file as a named
 *    gap rather than an empty box;
 *  - the "move it to a CSV" tip under a Markdown table over 10 rows, for a
 *    person who can edit the note only, with the table itself unchanged.
 *
 * The gateway's half (the read header, the private-embed gap) is
 * `apps/mcp/test/tableEmbeds.test.mjs`.
 *
 * ## Sabotage record
 *
 * Applied, run, observed failing, reverted (2026-12-03).
 *
 *  1. `imageRows` without its CSV exclusion
 *     → "a CSV line is never an image row" fails.
 *  2. `csvEmbedRows` without the `selectionTouches` check
 *     → "the caret on the line gives the Markdown back" fails.
 *  3. `wantsTableTip` ignoring `canEdit`
 *     → "a reader gets no tip" fails.
 */

import { describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView, WidgetType } from "@codemirror/view";

import { decorationsFor, markdownLanguage } from "../features/console/files/livePreview";
import { imageRows } from "../features/console/files/imageBlock";
import { listHost, type ListHostContext } from "../features/console/files/listBlock/model";
import { CSV_EMBED_ROWS, csvEmbedHeight, csvEmbedRows } from "../features/console/files/csvEmbed/model";
import { CsvEmbedWidget, hiddenPastRight } from "../features/console/files/csvEmbed/widget";
import { TableTipWidget } from "../features/console/files/csvEmbed/tip";
import { TableGridWidget } from "../features/console/files/livePreview/tableWidget";
import { parsed } from "./livePreview/fixtures";

const CSV = `name,amount:usd\n${Array.from({ length: 30 }, (_, index) => `item-${index + 1},${index + 1}`).join("\n")}\n`;

function hostWith(overrides: Partial<ListHostContext> = {}): ListHostContext {
  return {
    load: async () => ({ notes: [], complete: true }),
    open: () => undefined,
    readBody: async (path) => (path === "data/budget.csv" ? { text: CSV, encrypted: false } : null),
    selfPath: "notes/plan.md",
    ...overrides,
  };
}

function stateFor(doc: string, options: { cursor?: number; host?: ListHostContext | null; readOnly?: boolean } = {}): EditorState {
  const { cursor = doc.length, host = hostWith(), readOnly = false } = options;
  return parsed(EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [
      markdownLanguage(),
      listHost.of({ current: host }),
      EditorState.readOnly.of(readOnly),
    ],
  }));
}

const NOTE = "# Plan\n\n![[data/budget.csv]]\n\nThe end.";
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function widgets(state: EditorState): WidgetType[] {
  const found: WidgetType[] = [];
  decorationsFor(state).between(0, state.doc.length, (_from, _to, value) => {
    const widget = (value.spec as { widget?: WidgetType }).widget;
    if (widget !== undefined) found.push(widget);
  });
  return found;
}

describe("which lines are drawn as a table", () => {
  test("a line that is one CSV embed, resolved from the workspace root", () => {
    const state = stateFor(NOTE);
    const [row] = csvEmbedRows(state);
    expect(row.path).toBe("data/budget.csv");
    expect(row.target).toBe("data/budget.csv");
    expect(state.doc.sliceString(row.from, row.to)).toBe("![[data/budget.csv]]");
    expect(widgets(state).filter((widget) => widget instanceof CsvEmbedWidget)).toHaveLength(1);
  });

  test("the inline form counts, and a bare name resolves beside the note", () => {
    expect(csvEmbedRows(stateFor("![](budget.csv)\n\nx"))[0].path).toBe("notes/budget.csv");
  });

  test("a CSV line is never an image row", () => {
    expect(imageRows(stateFor(NOTE))).toEqual([]);
    expect(imageRows(stateFor("![[a.png]] ![[data/budget.csv]]\n\nx"))).toEqual([]);
  });

  test("not in a sentence, not two on a line, not beside an image", () => {
    expect(csvEmbedRows(stateFor("See ![[data/budget.csv]] here.\n\nx"))).toEqual([]);
    expect(csvEmbedRows(stateFor("![[data/a.csv]] ![[data/b.csv]]\n\nx"))).toEqual([]);
    expect(csvEmbedRows(stateFor("![[a.png]] ![[data/budget.csv]]\n\nx"))).toEqual([]);
  });

  test("not a linked (rather than embedded) CSV", () => {
    expect(csvEmbedRows(stateFor("[[data/budget.csv]]\n\nx"))).toEqual([]);
  });

  test("not inside code", () => {
    expect(csvEmbedRows(stateFor("```\n![[data/budget.csv]]\n```\n\nx"))).toEqual([]);
  });

  test("an unclosed embed is text, and does not swallow the lines after it", () => {
    const doc = "![[data/budget.csv\n\nStill a paragraph.\n\n![[data/other.csv]]\n\nx";
    const rows = csvEmbedRows(stateFor(doc));
    expect(rows.map((row) => row.target)).toEqual(["data/other.csv"]);
  });

  test("an unclosed fence holds only what follows it, as it does for everything", () => {
    const doc = "![[data/budget.csv]]\n\n```\nunfinished code\n![[data/other.csv]]";
    expect(csvEmbedRows(stateFor(doc, { cursor: doc.indexOf("unfinished") })).map((row) => row.target)).toEqual(["data/budget.csv"]);
  });

  test("the caret on the line gives the Markdown back", () => {
    expect(csvEmbedRows(stateFor(NOTE, { cursor: NOTE.indexOf("![[") + 3 }))).toEqual([]);
  });

  test("a surface that cannot read a file leaves the embed as text", () => {
    expect(csvEmbedRows(stateFor(NOTE, { host: null }))).toEqual([]);
    expect(csvEmbedRows(stateFor(NOTE, { host: hostWith({ readBody: undefined }) }))).toEqual([]);
  });

  test("an embed that climbs out of the workspace is drawn as a gap, not read", () => {
    const [row] = csvEmbedRows(stateFor("![[../../x.csv]]\n\nx"));
    expect(row.path).toBeNull();
  });
});

describe("the right edge of a table wider than the column (N-H2)", () => {
  test("casts its shadow while columns are still out of sight, and not once the reader has reached the last one", () => {
    // A 12-column lifecycle.csv in a 340px phone column: 2112px of table.
    expect(hiddenPastRight(0, 340, 2112)).toBe(true);
    expect(hiddenPastRight(2112 - 340, 340, 2112)).toBe(false);
    // A pixel of rounding is not a column, and a table that fits casts nothing.
    expect(hiddenPastRight(1771, 340, 2112)).toBe(false);
    expect(hiddenPastRight(0, 340, 340)).toBe(false);
    // Not yet laid out: nothing to say.
    expect(hiddenPastRight(0, 0, 0)).toBe(false);
  });
});

describe("the drawn table", () => {
  /** The bordered box inside the widget's root, which holds the reserved height. */
  function draw(host: ListHostContext, doc = NOTE): HTMLElement {
    const view = new EditorView({ state: stateFor(doc, { host }) });
    const [row] = csvEmbedRows(view.state);
    const root = new CsvEmbedWidget(row, { current: host }).toDOM(view);
    expect(root.className).toBe("cm-lp-csv");
    return root.querySelector(".cm-lp-csv-box") as HTMLElement;
  }

  test("reserves the height of 20 rows before the file arrives, then holds its rows' height as a floor, so a long cell can wrap", async () => {
    const dom = draw(hostWith());
    expect(dom.style.height).toBe(`${csvEmbedHeight(CSV_EMBED_ROWS)}px`);
    await flush();
    expect(dom.style.height).toBe("");
    expect(dom.style.minHeight).toBe(`${csvEmbedHeight(20)}px`);
  });

  test("a long cell keeps all of its text on the page, with no hover title standing in for it", async () => {
    const long = "fetch not found x22; Google sign-in and calendar not connected x7, asked again and again";
    const dom = draw(hostWith({ readBody: async () => ({ text: `cause,evidence\nC,"${long}"\n`, encrypted: false }) }));
    await flush();
    const cell = dom.querySelector("tbody td:last-child") as HTMLElement;
    expect(cell.textContent).toBe(long);
    expect(cell.querySelector(".cm-lp-csv-cell")?.textContent).toBe(long);
    expect(dom.querySelector("[title]")).toBeNull();
  });

  test("shows the header and the first 20 rows, never every row", async () => {
    const dom = draw(hostWith());
    await flush();
    // Each header carries its column's type glyph, as the sheet grid's does.
    expect([...dom.querySelectorAll("th")].map((cell) => cell.textContent)).toEqual(["Aaname", "$amount"]);
    const rows = dom.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(20);
    expect(rows[19].textContent).toBe("item-20$20");
    expect(dom.textContent).not.toContain("item-21");
    // One caption, under the frame: the path, the count, and the only link.
    const caption = dom.querySelector(".cm-lp-csv-cap");
    expect(dom.lastElementChild).toBe(caption);
    expect(caption?.querySelector(".cm-lp-csv-path")?.textContent).toBe("data/budget.csv");
    expect(caption?.querySelector(".cm-lp-csv-wide")?.textContent).toBe("· showing 20 of 30 rows");
    expect(caption?.querySelector(".cm-lp-csv-narrow")?.textContent).toBe("· 20 of 30");
    expect(caption?.querySelector(".cm-lp-csv-open")?.textContent).toBe("Open full table");
    expect(dom.querySelectorAll(".cm-lp-csv-open")).toHaveLength(1);
  });

  test("the cut reads as a cut: the last row shown fades when the file has more, and figures are right-aligned", async () => {
    const dom = draw(hostWith());
    await flush();
    const rows = dom.querySelectorAll("tbody tr");
    expect(rows[19].classList.contains("cm-lp-csv-fade")).toBe(true);
    expect(rows[18].classList.contains("cm-lp-csv-fade")).toBe(false);
    const [name, amount] = [...rows[0].querySelectorAll("td")];
    expect(name.classList.contains("cm-lp-csv-n")).toBe(false);
    expect(amount.classList.contains("cm-lp-csv-n")).toBe(true);
    // Headings sit left over every column, as the sheet grid's do (artboard-csv); only the figures align right.
    expect([...dom.querySelectorAll("th")].some((cell) => cell.classList.contains("cm-lp-csv-n"))).toBe(false);
  });

  test("cells read as the sheet grid shows them: money with its sign, a checkbox as a box", async () => {
    const dom = draw(hostWith({ readBody: async () => ({ text: "plan,price:usd,digest:checkbox\nFree,0,false\nTeam,12,true\n", encrypted: false }) }));
    await flush();
    const cells = [...dom.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
    expect(cells).toEqual([["Free", "$0", "\u2610"], ["Team", "$12", "\u2611"]]);
  });

  test("a short file says only its row count, and fades nothing", async () => {
    const dom = draw(hostWith({ readBody: async () => ({ text: "plan,seats\nFree,1\nTeam,10\n", encrypted: false }) }));
    await flush();
    expect(dom.querySelector(".cm-lp-csv-wide")?.textContent).toBe("· 2 rows");
    expect(dom.querySelector(".cm-lp-csv-fade")).toBeNull();
    // An untyped column of figures is right-aligned too.
    expect(dom.querySelector("tbody td:last-child")?.classList.contains("cm-lp-csv-n")).toBe(true);
  });

  test("Open full table opens the file", async () => {
    const opened: string[] = [];
    const dom = draw(hostWith({ open: (path) => opened.push(path) }));
    await flush();
    (dom.querySelector(".cm-lp-csv-open") as HTMLButtonElement).click();
    expect(opened).toEqual(["data/budget.csv"]);
  });

  test("a missing or renamed file is a named gap, not an empty box", async () => {
    const dom = draw(hostWith(), "![[data/renamed.csv]]\n\nx");
    await flush();
    expect(dom.textContent).toBe("Embed not found: data/renamed.csv");
    expect(dom.querySelector("table")).toBeNull();
    expect(dom.style.height).toBe("");
  });

  test("an encrypted file says so rather than showing its envelope", async () => {
    const dom = draw(hostWith({ readBody: async () => ({ text: "ENVELOPE", encrypted: true }) }));
    await flush();
    expect(dom.textContent).toBe("Embed not shown: data/budget.csv is encrypted");
  });
});

describe("the tip on a long Markdown table", () => {
  const table = (rows: number) =>
    `| a | b |\n| --- | --- |\n${Array.from({ length: rows }, (_, index) => `| ${index} | x |`).join("\n")}\n\nAfter.`;

  test("over 10 rows, a person editing the note gets the tip, and the table is still a table", () => {
    const found = widgets(stateFor(table(11)));
    expect(found.some((widget) => widget instanceof TableTipWidget)).toBe(true);
    expect(found.some((widget) => widget instanceof TableGridWidget)).toBe(true);
  });

  test("10 rows or fewer gets none", () => {
    expect(widgets(stateFor(table(10))).some((widget) => widget instanceof TableTipWidget)).toBe(false);
  });

  test("a reader gets no tip", () => {
    expect(widgets(stateFor(table(30), { readOnly: true })).some((widget) => widget instanceof TableTipWidget)).toBe(false);
  });

  test("the tip says how many rows, in the spec's words, with a dismiss", () => {
    const view = new EditorView({ state: stateFor(table(14)) });
    const dom = new TableTipWidget(14, "| a | b |").toDOM(view);
    expect(dom.textContent).toBe("14 rows. Move this to a CSV and embed it.");
    expect(dom.querySelector("button")?.getAttribute("aria-label")).toBe("Dismiss");
  });

  test("dismissing it hides it for that table, and not for another", () => {
    const view = new EditorView({ state: stateFor(table(14)) });
    const tip = () => widgets(view.state).find((widget) => widget instanceof TableTipWidget);
    expect(tip()).toBeDefined();
    const dom = (tip() as TableTipWidget).toDOM(view);
    (dom.querySelector("button") as HTMLButtonElement).click();
    expect(tip()).toBeUndefined();
    const other = `| c | d |\n| --- | --- |\n${Array.from({ length: 12 }, () => "| 1 | 2 |").join("\n")}\n`;
    expect(widgets(stateFor(other)).some((widget) => widget instanceof TableTipWidget)).toBe(true);
  });
});
