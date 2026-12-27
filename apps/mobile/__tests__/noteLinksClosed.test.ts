/**
 * @jest-environment jsdom
 */

/**
 * A public link opens one note (Dev, 2026-12-26), so a link inside it to another
 * note is plain words: no link mark, and no press opens anything. A web link in
 * the same note still opens.
 *
 * Sabotage: dropping `closed` from `spansOf` fails "a press on it opens nothing".
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { livePreview } from "../features/console/files/livePreview";
import { noteLinks, type NoteLinkContext } from "../features/console/files/noteLinks";

const DOC = "[[areas/budget]] and [the plan](plan.md) and [the site](https://example.com).";

// jsdom lays nothing out; CodeMirror asks when a press falls through to it.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

function mount(closed: boolean) {
  const opened: string[] = [];
  const current: NoteLinkContext = {
    path: "home.md",
    closed,
    onOpen: (path) => opened.push(path),
    onOpenUrl: (url) => opened.push(url),
  };
  const parent = document.createElement("div");
  document.body.append(parent);
  view = new EditorView({
    parent,
    state: EditorState.create({ doc: DOC, extensions: [markdown({ base: markdownLanguage }), livePreview(), noteLinks({ current })] }),
  });
  const press = (selector: string) =>
    view!.dom
      .querySelectorAll(selector)
      .forEach((link) => link.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })));
  return { editor: view, opened, press };
}

describe("links to notes on a page that opens no other note", () => {
  test("are drawn as plain words", () => {
    const { editor } = mount(true);
    expect(editor.dom.querySelectorAll(".cm-note-link, .cm-note-link-unresolved")).toHaveLength(0);
    expect(editor.dom.querySelectorAll(".cm-note-link-closed")).toHaveLength(2);
  });

  test("a press on it opens nothing", () => {
    const { opened, press } = mount(true);
    press(".cm-note-link-closed .cm-lp-link");
    expect(opened).toEqual([]);
  });

  test("a web link in the same note still opens", () => {
    const { editor, opened } = mount(true);
    const web = [...editor.dom.querySelectorAll(".cm-lp-link")].filter((link) => link.closest(".cm-note-link-closed") === null);
    expect(web.map((link) => link.textContent)).toEqual(["the site"]);
    web[0]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    expect(opened).toEqual(["https://example.com"]);
  });

  test("anywhere else they open as before", () => {
    const { opened, press } = mount(false);
    press(".cm-note-link");
    expect(opened).toEqual(["areas/budget.md"]);
  });
});
