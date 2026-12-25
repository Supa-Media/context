/**
 * @jest-environment jsdom
 */

/**
 * Find in note on a phone is drawn below the top keys, outside the note. Inside the note it scrolled away with it, a
 * browser being unable to pin anything inside a scroller that is itself moved, and it covered the note's title.
 */

import { describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { findPlace, offerFindPlace } from "../../features/console/files/editorReach";
import { closeFindPanel, findInNote, openFind } from "../../features/console/files/findInNote";

function mount() {
  const parent = document.body.appendChild(document.createElement("div"));
  const under = document.body.appendChild(document.createElement("div"));
  const view = new EditorView({ parent, state: EditorState.create({ doc: "Harbor refit\n\nThe east slip.\n", extensions: [findInNote()] }) });
  return { view, under, bar: (root: ParentNode) => root.querySelector(".cm-ctx-find") };
}

describe("where the find bar is drawn", () => {
  test("given a place, the bar is in it and not in the note", () => {
    const { view, under, bar } = mount();
    openFind(view, under);
    expect(bar(under)).not.toBeNull();
    expect(bar(view.dom)).toBeNull();
    // The box it is in declares the editor's colours, which the bar is drawn in.
    expect(bar(under)?.closest(".cm-lp-root")).not.toBeNull();
    view.destroy();
  });

  test("the note starts below the bar while it is open, and where it was once it is closed", () => {
    const { view, under, bar } = mount();
    openFind(view, under);
    expect(view.dom.classList.contains("cm-ctx-finding")).toBe(true);
    expect(closeFindPanel(view)).toBe(true);
    expect(bar(under)).toBeNull();
    expect(view.dom.classList.contains("cm-ctx-finding")).toBe(false);
    view.destroy();
  });

  test("opened twice, there is one bar in one box", () => {
    const { view, under } = mount();
    openFind(view, under);
    closeFindPanel(view);
    openFind(view, under);
    expect(under.querySelectorAll(".cm-ctx-find")).toHaveLength(1);
    expect(under.children).toHaveLength(1);
    view.destroy();
  });

  test("its close key leaves no match selected and the caret out of the note", () => {
    const { view, under } = mount();
    openFind(view, under);
    const field = under.querySelector<HTMLInputElement>("input")!;
    field.value = "slip";
    field.dispatchEvent(new Event("input"));
    under.querySelector<HTMLButtonElement>("[aria-label='Next match']")!.click();
    expect(view.state.selection.main.empty).toBe(false);
    under.querySelector<HTMLButtonElement>("[aria-label='Close find']")!.click();
    expect(under.querySelector(".cm-ctx-find")).toBeNull();
    expect(view.state.selection.main.empty).toBe(true);
    expect(view.hasFocus).toBe(false);
    view.destroy();
  });

  test("given no place, the bar is over the note as it always was", () => {
    const { view, under, bar } = mount();
    openFind(view, null);
    expect(bar(view.dom)).not.toBeNull();
    expect(bar(under)).toBeNull();
    expect(view.dom.classList.contains("cm-ctx-finding")).toBe(false);
    view.destroy();
  });

  test("a place is taken back only by whoever offered it", () => {
    const first = document.createElement("div");
    const second = document.createElement("div");
    const withdrawFirst = offerFindPlace(first);
    const withdrawSecond = offerFindPlace(second);
    withdrawFirst();
    expect(findPlace()).toBe(second);
    withdrawSecond();
    expect(findPlace()).toBeNull();
  });
});
