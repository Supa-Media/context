/**
 * @jest-environment jsdom
 */
/**
 * TYPING ``` OFFERS EVERY BLOCK THE EDITOR DRAWS, AND EACH ONE DRAWS AS PICKED.
 *
 * Dev, 2026-12-11: only "form" was offered. Pinned here:
 *
 *  - a fresh fence offers csv, form, list, mermaid and html-preview;
 *  - each starter, accepted on a fresh line, is closed and is found by the
 *    same pass that draws it (the list one once a folder is named);
 *  - a fence being renamed gets no second closing fence;
 *  - backticks typed to close another code block offer nothing, so Enter
 *    there still closes the block rather than inserting one.
 *
 * ## Sabotage record
 *
 * Applied, run, observed failing, reverted (2026-12-11).
 *
 *  1. `fenceStarter` ignoring `close` (never closing) → "each starter draws" fails.
 *  2. `formSpotAt` without the `openFenceAt` guard → "closing another block offers nothing" fails.
 */

import { describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";

import { markdownLanguage } from "../features/console/files/livePreview";
import { csvFences } from "../features/console/files/csvEmbed/fence";
import { diagramHost, mermaidFences } from "../features/console/files/livePreview/diagram";
import { htmlPreviews } from "../features/console/files/livePreview/htmlPreview";
import { formChoicesFor, formSpotAt, type FormChoice } from "../features/console/files/formComplete";
import { parseFormBlocks } from "../../mcp/src/forms.js";
import { parseListBlocks } from "../../mcp/src/lists/parseBlock.js";

function at(withCaret: string): { doc: string; pos: number } {
  const pos = withCaret.indexOf("|");
  return { doc: withCaret.slice(0, pos) + withCaret.slice(pos + 1), pos };
}

function choicesAt(withCaret: string): FormChoice[] {
  const { doc, pos } = at(withCaret);
  const found = formSpotAt(doc, pos);
  return found === null ? [] : formChoicesFor(found.spot);
}

/** The note after picking `label` at the caret, and where the caret lands. */
function pick(withCaret: string, label: string): { text: string; caret: number } {
  const { doc, pos } = at(withCaret);
  const found = formSpotAt(doc, pos)!;
  const choice = formChoicesFor(found.spot).find((c) => c.label === label)!;
  const insert = choice.insert ?? choice.label;
  const from = pos - found.back;
  const text = doc.slice(0, from) + insert + doc.slice(pos);
  return { text, caret: from + insert.length - (choice.caretBack ?? 0) };
}

function stateOf(text: string): EditorState {
  // The caret rests on its own line below, away from the block, so it draws;
  // a diagram host is configured, as the web console does.
  const doc = `${text}\n\nend`;
  const host = diagramHost.of({ frameUrl: "https://example.test/frame" });
  return EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdownLanguage(), host] });
}

describe("the fence offer", () => {
  test("a fresh fence offers every block the editor draws", () => {
    expect(choicesAt("Intro\n\n```|").map((c) => c.label)).toEqual(["csv", "form", "list", "mermaid", "html-preview", "html-block"]);
  });

  test("a word already typed is still offered (the list filters it)", () => {
    expect(choicesAt("```me|").map((c) => c.label)).toContain("mermaid");
    expect(choicesAt("```html-p|").map((c) => c.label)).toContain("html-preview");
  });

  test("each starter draws", () => {
    expect(csvFences(stateOf(pick("```|", "csv").text))).toHaveLength(1);
    expect(mermaidFences(stateOf(pick("```|", "mermaid").text))).toHaveLength(1);
    expect(htmlPreviews(stateOf(pick("```|", "html-preview").text))).toHaveLength(1);
    expect(htmlPreviews(stateOf(pick("```|", "html-preview").text))[0].height).toBe(160);

    const form = parseFormBlocks(pick("```|", "form").text) as Array<{ error?: string }>;
    expect(form).toHaveLength(1);
    expect(form[0].error).toBeUndefined();

    const list = pick("```|", "list");
    const named = list.text.slice(0, list.caret) + "writing" + list.text.slice(list.caret);
    const lists = parseListBlocks(named) as Array<{ error?: string; config?: { from?: string } }>;
    expect(lists).toHaveLength(1);
    expect(lists[0].error).toBeUndefined();
  });

  test("the list starter leaves the caret on its folder", () => {
    const { text, caret } = pick("```|", "list");
    expect(text.slice(0, caret).endsWith("from: ")).toBe(true);
  });

  test("a fence being renamed gets no second closing fence", () => {
    const { text } = pick("```|\na,b\n1,2\n```", "csv");
    expect(text.match(/^```\s*$/gm)).toHaveLength(1);
  });

  test("a tilde fence is closed with tildes", () => {
    const { text } = pick("~~~|", "csv");
    expect(text.endsWith("\n~~~")).toBe(true);
  });

  test("closing another block offers nothing", () => {
    expect(choicesAt("```js\nconst a = 1;\n```|")).toEqual([]);
    expect(choicesAt("```html-preview height=160\n<b>x</b>\n```|")).toEqual([]);
  });
});
