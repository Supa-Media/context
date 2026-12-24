/**
 * @jest-environment jsdom
 *
 * A PICTURE ON A LINE THAT ALSO HAS WORDS (Dev2, 2026-12-24: "whats with images
 * loading like this", over seven lines of `Label: ![[upload-….webp]]` drawn as
 * raw text). The words stay, the picture is drawn under them, and the embed's
 * text is off the screen.
 */

import { describe, expect, test } from "@jest/globals";
import { deleteCharBackward } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { decorationsFor, livePreview, markdownLanguage } from "../features/console/files/livePreview";
import { setEditorEngaged } from "../features/console/files/livePreview/engagement";
import { markdownShown } from "../features/console/files/livePreview/symbols";
import { InlineImagesWidget, imageBlock, imageRows, inlineImages } from "../features/console/files/imageBlock";
import { parsed } from "./livePreview/fixtures";

const stateFor = (doc: string) => parsed(EditorState.create({ doc, extensions: [markdownLanguage()] }));
const targets = (doc: string) =>
  inlineImages(stateFor(doc)).map(({ row }) => row.line.images.map((image) => image.target));

function mount(doc: string, shown = false, anchor = 0): EditorView {
  const parent = document.createElement("div");
  document.body.append(parent);
  const load = (target: string) => Promise.resolve(`data:${target}`);
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: { anchor },
      extensions: [
        markdownLanguage(),
        markdownShown.init(() => shown),
        livePreview(),
        imageBlock({ current: { load, upload: async () => ({ error: "no" }) } }, () => {}),
      ],
    }),
  });
}

describe("which pictures are drawn under their line", () => {
  test("a label and a picture, on lines of one paragraph", () => {
    expect(targets("Home: ![[a.webp]]\nSearch (M5): ![[b.png|320]]")).toEqual([["a.webp"], ["b.png"]]);
  });

  test("a list item, a quote, and an inline embed", () => {
    expect(targets("- ![[a.png]]\n\n> see ![[b.png]]\n\nand ![alt](c.jpg) here")).toEqual([["a.png"], ["b.png"], ["c.jpg"]]);
  });

  test("a line of nothing but pictures is still a row, not this", () => {
    expect(targets("![[a.png]] ![[b.png]]")).toEqual([]);
    expect(imageRows(stateFor("![[a.png]] ![[b.png]]")).length).toBe(1);
  });

  test("code, tables, notes, sheets, pages and a link's badge are left alone", () => {
    for (const doc of [
      "```md\nsee ![[a.png]]\n```",
      "write `![[a.png]]` to embed",
      "| a | b |\n| - | - |\n| x | ![[a.png]] |",
      "see ![[a note]]",
      "see ![[rows.csv]]",
      "see ![[mock.html]]",
      "ci [![build](badge.png)](https://example.com)",
    ]) {
      expect({ doc, drawn: targets(doc) }).toEqual({ doc, drawn: [] });
    }
  });
});

describe("in the editor", () => {
  const doc = "Notes home: ![[a.webp]]\nnext";
  const line = (view: EditorView) => view.contentDOM.querySelector(".cm-line")!;

  test("the words show, the embed's text does not, and the picture is in the line", async () => {
    const view = mount(doc);
    await new Promise((done) => setTimeout(done, 0));
    expect(line(view).textContent).toBe("Notes home:");
    expect(line(view).querySelector(".cm-lp-image-img")!.getAttribute("src")).toBe("data:a.webp");
    expect(line(view).querySelector(".cm-lp-image-handle")).toBeNull();
    view.destroy();
  });

  test("typing in the words does not draw the picture again", () => {
    const view = mount(doc);
    const picture = line(view).querySelector(".cm-lp-image-img");
    view.dispatch({ changes: { from: 0, insert: "My " } });
    expect(line(view).textContent).toBe("My Notes home:");
    expect(line(view).querySelector(".cm-lp-image-img")).toBe(picture);
    view.destroy();
  });

  test("a space typed after the words stays on screen, before the picture", () => {
    const [{ embeds }] = inlineImages(stateFor("Home:  ![[a.png]]"));
    expect(embeds[0].from).toBe("Home: ".length);
  });

  test("Backspace after the picture removes the whole embed and nothing else", () => {
    const view = mount(doc, false, doc.indexOf("\n"));
    deleteCharBackward(view);
    expect(view.state.doc.toString()).toBe("Notes home:\nnext");
    view.destroy();
  });

  test("with Show Markdown on, the caret brings the embed back and the picture stays", () => {
    const view = mount(doc, true);
    view.dispatch({ selection: { anchor: 14 }, effects: setEditorEngaged.of(true) });
    expect(line(view).textContent).toContain("![[a.webp]]");
    expect(line(view).querySelector(".cm-lp-image-img")).not.toBeNull();
    view.destroy();
  });

  test("a list marker, a checkbox and a quote keep the space that makes them one", () => {
    for (const text of ["- ![[a.png]]", "- [ ] ![[a.png]]", "> ![[a.png]]", "1. ![[a.png]]"]) {
      const [{ embeds }] = inlineImages(stateFor(text));
      expect({ text, from: embeds[0].from }).toEqual({ text, from: text.indexOf("![[") });
    }
  });

  test("the pictures are the inline drawing, one a line", () => {
    let drawn = 0;
    decorationsFor(stateFor("a ![[a.png]] b ![[b.png]]")).between(0, 100, (_from, _to, value) => {
      if (value.spec.widget instanceof InlineImagesWidget) drawn += 1;
    });
    expect(drawn).toBe(1);
  });
});
