/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { insertNewlineAndIndent } from "@codemirror/commands";
import { lightColors } from "../features/design/tokens";
import { liveEditorCss } from "../features/console/files/liveEditorWeb/stylesheet";
import { frontmatterBlock, frontmatterHidden } from "../features/console/files/livePreview/frontmatter";
import {
  propertySlot,
  propertySlotAt,
  showPropertySlot,
  spacedBelow,
} from "../features/console/files/liveEditorWeb/propertySlot";

/**
 * The box under a note's title that the property chips are portalled into
 * (`liveEditorWeb/propertySlot.ts`).
 *
 * ## Sabotage record
 *
 * Run as temporary local edits, and reverted.
 *
 * 1. **`destroy` removing the host unconditionally** — "the host moves with
 *    the box when the title stops being one" fails: the old box, destroyed
 *    after the new one was drawn, took the host out of it.
 * 2. **`propertySlotAt` ignoring the front matter** — "after the front matter
 *    in a note with no title" fails: the box landed inside the folded block.
 * 3. **`keepFocus` left out of `propertySlot`** — "keeps the focus of what is
 *    in it when it is redrawn" fails: the focus went to the page.
 */

const views: EditorView[] = [];
afterEach(() => {
  while (views.length > 0) views.pop()!.destroy();
  document.body.innerHTML = "";
});

const at = (doc: string) => propertySlotAt(EditorState.create({ doc }));

describe("where the box goes", () => {
  test("after the title line", () => {
    expect(at("# Cafe\n\nWords.")).toEqual({ pos: "# Cafe".length, side: 1 });
  });

  test("after the title, past the front matter", () => {
    const doc = "---\nstatus: to do\n---\n\n# Cafe\n\nWords.";
    expect(at(doc)).toEqual({ pos: doc.indexOf("# Cafe") + "# Cafe".length, side: 1 });
  });

  test("before the first line of the body in a note with no title", () => {
    expect(at("Words.")).toEqual({ pos: 0, side: -1 });
  });

  test("after the front matter in a note with no title", () => {
    const doc = "---\nstatus: to do\n---\nWords.";
    expect(at(doc)).toEqual({ pos: doc.indexOf("Words."), side: -1 });
  });

  test("past the blank lines under the front matter, which are folded away with it", () => {
    const doc = "---\nstatus: to do\n---\n\n\nWords.";
    expect(at(doc)).toEqual({ pos: doc.indexOf("Words."), side: -1 });
  });

  test("an empty note still has a place", () => {
    expect(at("")).toEqual({ pos: 0, side: -1 });
  });
});

function editor(doc: string) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc, extensions: [propertySlot()] }), parent });
  views.push(view);
  return view;
}

describe("the box", () => {
  test.each(["\n\nWords.", "\n\n", "\n", ""])("is drawn beside the folded front matter, with %j after it", (after) => {
    const doc = `---\nstatus: to do\n---${after}`;
    const front = frontmatterBlock(doc)!;
    const fold = EditorView.decorations.of(Decoration.set([frontmatterHidden.range(front.from, front.to)]));
    const view = new EditorView({ state: EditorState.create({ doc, extensions: [propertySlot(), fold] }), parent: document.body });
    views.push(view);
    const host = document.createElement("div");
    showPropertySlot(view, host);
    expect(host.isConnected).toBe(true);
  });

  test("says when the name is drawn over it rather than in the text", () => {
    for (const [doc, untitled] of [["# Cafe\n\nWords.", false], ["Words.", true]] as const) {
      const view = editor(doc);
      showPropertySlot(view, document.createElement("div"));
      expect(view.dom.querySelector(".cm-lp-property-slot")!.classList.contains("cm-lp-property-slot-untitled")).toBe(untitled);
    }
  });

  test("holds the host, and is not editable", () => {
    const view = editor("# Cafe\n\nWords.");
    const host = document.createElement("div");
    showPropertySlot(view, host);
    const box = view.dom.querySelector<HTMLElement>(".cm-lp-property-slot");
    expect(box).not.toBeNull();
    expect(box!.contains(host)).toBe(true);
    expect(box!.contentEditable).toBe("false");
  });

  test("the chips' host survives the title being retyped", () => {
    const view = editor("# Cafe\n\nWords.");
    const host = document.createElement("div");
    showPropertySlot(view, host);
    for (const letter of " opening") {
      view.dispatch({ changes: { from: view.state.doc.line(1).to, insert: letter } });
    }
    expect(view.state.doc.line(1).text).toBe("# Cafe opening");
    expect(host.isConnected).toBe(true);
    expect(view.dom.querySelectorAll(".cm-lp-property-slot")).toHaveLength(1);
  });

  test("the host moves with the box when the title stops being one", () => {
    const view = editor("# Cafe\n\nWords.");
    const host = document.createElement("div");
    showPropertySlot(view, host);
    view.dispatch({ changes: { from: 0, to: 2 } });
    expect(view.state.doc.line(1).text).toBe("Cafe");
    expect(host.isConnected).toBe(true);
    view.dispatch({ changes: { from: 0, insert: "# " } });
    expect(host.isConnected).toBe(true);
    expect(view.dom.querySelectorAll(".cm-lp-property-slot")).toHaveLength(1);
  });

  test("is taken away with null", () => {
    const view = editor("# Cafe");
    const host = document.createElement("div");
    showPropertySlot(view, host);
    showPropertySlot(view, null);
    expect(view.dom.querySelector(".cm-lp-property-slot")).toBeNull();
    expect(host.isConnected).toBe(false);
  });
});

/*
  A note just made on a phone draws nothing in the box (`PropertyChips.tsx`), and the box's padding was the only space
  between its title and words typed after Enter (SUPA-343).

  SABOTAGE: `padding: 0` for every empty box in `stylesheet.ts` fails the Enter test (0px, not 16px).
  `spacedBelow` always true, or always false, fails the table at the end. `updateDOM` always false fails the focus test.
*/
describe("the space under the title when the box is empty", () => {
  const NEW = "# \n\n";

  /** The editor on the note's own stylesheet, with an empty box, and what the box leaves under the title. */
  function styled(doc: string) {
    const sheet = document.createElement("style");
    sheet.textContent = liveEditorCss(lightColors);
    const view = editor(doc);
    view.dom.parentElement!.className = "cm-lp-root";
    document.body.appendChild(sheet);
    const host = document.createElement("div");
    showPropertySlot(view, host);
    const box = () => view.dom.querySelector<HTMLElement>(".cm-lp-property-slot")!;
    return { view, host, box, under: () => getComputedStyle(box()).paddingBottom };
  }

  function type(view: EditorView, words: string) {
    for (const letter of words) view.dispatch(view.state.replaceSelection(letter));
  }

  test("a title, Enter and words: 16, from the moment Enter is pressed", () => {
    const { view, under } = styled(NEW);
    view.dispatch({ selection: { anchor: 2 } });
    type(view, "Plan");
    expect(under()).toBe("0px");
    insertNewlineAndIndent(view);
    expect(under()).toBe("16px");
    type(view, "Two quotes");
    expect(view.state.doc.toString()).toBe("# Plan\nTwo quotes\n\n");
    expect(under()).toBe("16px");
  });

  test("the grey line and what is typed on it keep the blank line's own space", () => {
    const { view, under } = styled("# Plan\n\n");
    expect(under()).toBe("0px");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    type(view, "Two quotes");
    expect(under()).toBe("0px");
  });

  test("a box with something in it is spaced the same whatever is under it", () => {
    for (const doc of ["# Plan\nWords", "# Plan\n\nWords"]) {
      const { host, under } = styled(doc);
      host.appendChild(document.createElement("span"));
      expect(under()).toBe("16px");
    }
  });

  test("the box is kept when only its spacing changes, so nothing in it loses the focus", () => {
    const { view, host, box } = styled("# Plan\n\nWords");
    const field = host.appendChild(document.createElement("input"));
    field.focus();
    const before = box();
    view.dispatch({ changes: { from: "# Plan".length, to: "# Plan\n".length } });
    expect(box()).toBe(before);
    expect(document.activeElement).toBe(field);
  });

  test.each([
    ["# Plan", false],
    ["# Plan\n", false],
    ["# Plan\n\n", true],
    ["# Plan\n\n\n", false],
    ["# Plan\nWords", false],
    ["# Plan\n\nWords", true],
    ["---\nstatus: to do\n---\n\n# Plan\n\nWords", true],
    ["Words", false],
  ])("%j brings its own: %s", (doc, spaced) => {
    expect(spacedBelow(EditorState.create({ doc }))).toBe(spaced);
  });
});

describe("the focus", () => {
  function held(doc: string) {
    const view = editor(doc);
    const host = document.createElement("div");
    const field = host.appendChild(document.createElement("input"));
    showPropertySlot(view, host);
    return { view, host, field };
  }

  test("keeps the focus of what is in it when it is redrawn", () => {
    const { view, host, field } = held("# Cafe\n\nWords.");
    const box = host.parentElement;
    field.focus();
    // The title stops being one, so the box is drawn again somewhere else.
    view.dispatch({ changes: { from: 0, to: 2, insert: "" } });
    expect(host.parentElement).not.toBe(box);
    expect(document.activeElement).toBe(field);
  });

  test("never takes the focus from somewhere else", () => {
    const { view } = held("# Cafe\n\nWords.");
    const other = document.body.appendChild(document.createElement("input"));
    other.focus();
    view.dispatch({ changes: { from: 0, to: 2, insert: "" } });
    expect(document.activeElement).toBe(other);
  });
});
