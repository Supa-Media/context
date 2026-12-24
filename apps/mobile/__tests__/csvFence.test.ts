/**
 * @jest-environment jsdom
 */
/**
 * A ```csv FENCE IN A NOTE IS DRAWN AS A TABLE, AND ITS RAW TEXT STAYS ONE PRESS AWAY.
 *
 * What is pinned here, without a browser:
 *
 *  - which fences are a table: closed, tagged `csv` (any case), at the margin,
 *    with something in them; not an unclosed one, not one in the frontmatter,
 *    not one inside a longer fence, not another language;
 *  - the caret on the fence gives the Markdown back;
 *  - the drawn table: header and rows from the note with no host at all, at
 *    most 20 rows with the last faded, quoted cells and commas, ragged rows,
 *    a body that is not a table drawn as code;
 *  - the raw text: "Copy CSV" puts exactly the fence's body on the clipboard,
 *    and "Show source" puts the caret on the fence.
 *
 * ## Sabotage record
 *
 * Applied, run, observed failing, reverted (2026-12-03).
 *
 *  1. `csvFences` without the `selectionTouches` check
 *     → "the caret on the fence gives the Markdown back" fails.
 *  2. `csvFences` accepting an unclosed fence (no CodeMark count)
 *     → "an unclosed fence stays text" fails.
 *  3. `CsvFenceWidget` copying the drawn rows instead of `fence.body`
 *     → "Copy CSV puts the fence's own text on the clipboard" fails.
 */

import { describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView, WidgetType } from "@codemirror/view";

import { decorationsFor, markdownLanguage } from "../features/console/files/livePreview";
import { csvFences } from "../features/console/files/csvEmbed/fence";
import { CsvFenceWidget } from "../features/console/files/csvEmbed/fenceWidget";
import { CSV_EMBED_ROWS } from "../features/console/files/csvEmbed/model";
import { parsed } from "./livePreview/fixtures";

function stateFor(doc: string, options: { cursor?: number; readOnly?: boolean } = {}): EditorState {
  const { readOnly = false } = options;
  // With no cursor given, the caret rests on a closing line of its own text, away from every fence.
  const text = options.cursor === undefined ? `${doc}\n\nend` : doc;
  return parsed(EditorState.create({
    doc: text,
    selection: { anchor: options.cursor ?? text.length },
    extensions: [markdownLanguage(), EditorState.readOnly.of(readOnly)],
  }));
}

const PLAN = "phase,owner,days:number\nA1,Steve,2\nA2,Billy,3\nA3,Tess,5\n";
const NOTE = `# Plan\n\n\`\`\`csv\n${PLAN}\`\`\`\n\nThe end.`;

function widgets(state: EditorState): WidgetType[] {
  const found: WidgetType[] = [];
  decorationsFor(state).between(0, state.doc.length, (_from, _to, value) => {
    const widget = (value.spec as { widget?: WidgetType }).widget;
    if (widget !== undefined) found.push(widget);
  });
  return found;
}

function draw(doc: string): { root: HTMLElement; view: EditorView; widget: CsvFenceWidget } {
  const state = stateFor(doc);
  const view = new EditorView({ state, parent: document.body });
  const [fence] = csvFences(state);
  const widget = new CsvFenceWidget(fence);
  return { root: widget.toDOM(view), view, widget };
}

describe("which fences are drawn as a table", () => {
  test("a closed csv fence, with no host configured", () => {
    const [fence] = csvFences(stateFor(NOTE));
    expect(fence.body).toBe(PLAN.slice(0, -1));
    expect(NOTE.slice(fence.from, fence.to)).toBe(`\`\`\`csv\n${PLAN}\`\`\``);
    // A reader gets the drawing; a note being written gets the editable grid (`csvGridEditing.test.ts`).
    expect(widgets(stateFor(NOTE, { readOnly: true })).some((widget) => widget instanceof CsvFenceWidget)).toBe(true);
  });

  test("the tag is read in any case, and only as the first word", () => {
    expect(csvFences(stateFor("```CSV\na,b\n1,2\n```"))).toHaveLength(1);
    expect(csvFences(stateFor("```csv title=x\na,b\n1,2\n```"))).toHaveLength(1);
    expect(csvFences(stateFor("```csvx\na,b\n1,2\n```"))).toHaveLength(0);
    expect(csvFences(stateFor("```json\na,b\n1,2\n```"))).toHaveLength(0);
  });

  test("an unclosed fence stays text", () => {
    // The caret is on the first line, away from the fence, so only the missing close can keep it text.
    const doc = "intro\n\n```csv\na,b\n1,2\n\nmore text";
    expect(csvFences(stateFor(doc, { cursor: 0 }))).toHaveLength(0);
  });

  test("an empty fence stays code", () => {
    expect(csvFences(stateFor("```csv\n```"))).toHaveLength(0);
    expect(csvFences(stateFor("```csv\n  \n```"))).toHaveLength(0);
  });

  test("one inside a longer fence is the longer fence's text", () => {
    const doc = "````md\n```csv\na,b\n1,2\n```\n````\n";
    expect(csvFences(stateFor(doc))).toHaveLength(0);
  });

  test("nothing in the frontmatter", () => {
    const front = "---\nnote: |\n  ```csv\n  a,b\n  ```\n---\n";
    const doc = `${front}\n\`\`\`csv\na,b\n1,2\n\`\`\`\n`;
    const found = csvFences(stateFor(doc), front.length);
    expect(found).toHaveLength(1);
    expect(found[0].from).toBeGreaterThanOrEqual(front.length);
  });

  test("the caret on the fence gives the Markdown back", () => {
    const inside = NOTE.indexOf("A2");
    expect(csvFences(stateFor(NOTE, { cursor: inside }))).toHaveLength(0);
    expect(csvFences(stateFor(NOTE, { cursor: NOTE.indexOf("# Plan") }))).toHaveLength(1);
    expect(csvFences(stateFor(NOTE, { cursor: NOTE.length }))).toHaveLength(1);
  });

  test("two fences are two tables", () => {
    const doc = "```csv\na,b\n1,2\n```\n\ntext\n\n```csv\nc,d\n3,4\n```\n";
    expect(csvFences(stateFor(doc))).toHaveLength(2);
  });
});

describe("the drawn table", () => {
  test("header and rows from the note, with the type glyph and a caption", () => {
    const { root } = draw(NOTE);
    expect([...root.querySelectorAll("th")].map((cell) => cell.textContent)).toEqual([
      expect.stringContaining("phase"),
      expect.stringContaining("owner"),
      expect.stringContaining("days"),
    ]);
    expect(root.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(root.querySelector("tbody tr td")?.textContent).toBe("A1");
    expect(root.querySelector(".cm-lp-csv-count")?.textContent).toBe("· 3 rows");
    expect(root.querySelector("table")).not.toBeNull();
  });

  test("a figure column is right-aligned", () => {
    const { root } = draw(NOTE);
    expect(root.querySelectorAll("tbody tr td:nth-child(3).cm-lp-csv-n")).toHaveLength(3);
  });

  test("at most 20 rows, the last faded, the count saying how many", () => {
    const rows = Array.from({ length: 45 }, (_, index) => `r${index + 1},${index + 1}`).join("\n");
    const { root } = draw(`\`\`\`csv\nname,n\n${rows}\n\`\`\``);
    expect(root.querySelectorAll("tbody tr")).toHaveLength(CSV_EMBED_ROWS);
    expect(root.querySelectorAll("tr.cm-lp-csv-fade")).toHaveLength(1);
    expect(root.querySelector(".cm-lp-csv-wide")?.textContent).toBe("· showing 20 of 45 rows");
  });

  test("quoted cells keep their commas, quotes and line breaks", () => {
    const { root } = draw('```csv\nname,note\n"Smith, J","said ""hi"""\n"two\nlines",x\n```');
    const cells = [...root.querySelectorAll("tbody td")].map((cell) => cell.textContent);
    expect(cells).toEqual(["Smith, J", 'said "hi"', "two\nlines", "x"]);
  });

  test("a ragged row does not crash the table", () => {
    const { root } = draw("```csv\na,b,c\n1\n1,2,3,4\n```");
    expect(root.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(root.querySelectorAll("th")).toHaveLength(3);
  });

  test("a header with no rows is still a table", () => {
    const { root } = draw("```csv\na,b\n```");
    expect(root.querySelectorAll("th")).toHaveLength(2);
    expect(root.querySelectorAll("tbody tr")).toHaveLength(0);
  });
});

describe("the raw text", () => {
  test("Copy CSV puts the fence's own text on the clipboard", async () => {
    let copied: string | null = null;
    Object.assign(navigator, { clipboard: { writeText: async (text: string) => void (copied = text) } });
    const { root } = draw(NOTE);
    const button = root.querySelector<HTMLButtonElement>(".cm-lp-csv-copy");
    expect(button?.textContent).toBe("Copy CSV");
    button?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(copied).toBe(PLAN.slice(0, -1));
    expect(button?.textContent).toBe("Copied");
  });

  test("Show source puts the caret on the fence, so the Markdown comes back", () => {
    const state = stateFor(NOTE);
    const view = new EditorView({ state, parent: document.body });
    const [fence] = csvFences(state);
    const root = new CsvFenceWidget(fence).toDOM(view);
    root.querySelector<HTMLButtonElement>(".cm-lp-csv-source")?.click();
    expect(view.state.selection.main.head).toBe(fence.from);
    expect(csvFences(view.state)).toHaveLength(0);
  });

  test("the caption buttons and the scroller keep their presses; the rest places the caret", () => {
    const { root, widget } = draw(NOTE);
    const press = (selector: string) => {
      const event = new MouseEvent("mousedown", { bubbles: true });
      root.querySelector(selector)?.dispatchEvent(event);
      return widget.ignoreEvent({ target: root.querySelector(selector) } as unknown as Event);
    };
    expect(press(".cm-lp-csv-copy")).toBe(true);
    expect(press(".cm-lp-csv-scroll")).toBe(true);
    expect(press("table")).toBe(true);
    expect(press(".cm-lp-csv-cap")).toBe(false);
  });
});

describe("a body that is not a table", () => {
  test("a fence over the sheet row cap is drawn as the code it is, with a way to the source", () => {
    const body = `a\n${"1\n".repeat(50_001)}`.trimEnd();
    const state = stateFor(`\`\`\`csv\n${body}\n\`\`\``);
    const view = new EditorView({ state, parent: document.body });
    const [fence] = csvFences(state);
    const root = new CsvFenceWidget(fence).toDOM(view);
    expect(root.querySelector("table")).toBeNull();
    expect(root.querySelector("pre")?.textContent).toBe(body);
    expect(root.querySelector(".cm-lp-csv-source")).not.toBeNull();
  });
});
