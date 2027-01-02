/**
 * @jest-environment jsdom
 *
 * A PICTURE'S CONTROLS, AFTER THE NOTE AROUND IT HAS CHANGED.
 *
 * A row's widget is equal to the last one while its text is, so typing above a
 * picture moves it and keeps its DOM, listeners included. These press controls
 * drawn before the edit and read the note after it, and hold the `<img>` to
 * being one element for as long as the picture is the same picture.
 */

import { describe, expect, test } from "@jest/globals";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorExtensions } from "../features/console/files/editorSetup";
import { imageRows, imageSelection, planDrop } from "../features/console/files/imageBlock";

const DOC = "words\n\n![[paste-abc.png]]\n\nmore words\n";

function mount(doc = DOC, upload: () => Promise<{ target: string }> = async () => ({ target: "new.png" })) {
  const parent = document.createElement("div");
  document.body.append(parent);
  let loads = 0;
  let edits = 0;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        editorExtensions({
          editable: true,
          editableCompartment: new Compartment(),
          handlers: { current: { onChange: () => { edits += 1; }, onSave: () => {} } },
          images: {
            current: {
              load: async () => {
                loads += 1;
                return "data:image/png;base64,iVBORw0KGgo=";
              },
              upload,
            },
          },
        }),
      ],
    }),
  });
  return { view, loads: () => loads, edits: () => edits };
}

const at = (target: EventTarget, type: string, x = 40): void => {
  target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 40 }));
};
const one = (view: EditorView, selector: string): HTMLElement => view.dom.querySelector<HTMLElement>(selector)!;
function pick(view: EditorView): void {
  at(one(view, ".cm-lp-image"), "pointerdown", 4);
  at(window, "pointerup", 4);
}
const button = (view: EditorView, label: string): HTMLElement =>
  [...view.dom.querySelectorAll<HTMLElement>(".cm-lp-image-bar button")].find((each) => each.textContent === label)!;
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

describe("with lines typed above the picture", () => {
  test("a press still selects it and draws its bar", () => {
    const { view } = mount();
    view.dispatch({ changes: { from: 5, insert: "\n\n\n" } });
    pick(view);
    expect(view.state.field(imageSelection)).toEqual({ from: 10, index: 0 });
    expect(one(view, ".cm-lp-image-bar")).not.toBeNull();
    view.destroy();
  });

  test("Remove takes the picture and never the line now standing where it was", () => {
    const { view } = mount();
    pick(view);
    // Somebody else in the note: no selection of this editor's moves, so the bar stays up.
    view.dispatch({ changes: { from: 0, insert: "first\nsecond\nthird\n" } });
    at(button(view, "Remove"), "pointerdown");
    expect(view.state.doc.toString()).toBe("first\nsecond\nthird\nwords\n\nmore words\n");
    view.destroy();
  });

  test("a resize is written to the picture's own line", () => {
    const { view } = mount();
    view.dispatch({ changes: { from: 5, insert: "\n\n\n" } });
    at(one(view, ".cm-lp-image-handle-e"), "pointerdown", 400);
    at(window, "pointermove", 300);
    at(window, "pointerup", 300);
    expect(view.state.doc.toString()).toBe("words\n\n\n\n\n![[paste-abc.png|540]]\n\nmore words\n");
    view.destroy();
  });
});

describe("the picture stays on screen", () => {
  test("selecting, resizing and aligning keep its element and never fetch it again", async () => {
    const { view, loads } = mount();
    await settle();
    const img = one(view, ".cm-lp-image-img");
    pick(view);
    at(button(view, "M"), "pointerdown");
    at(one(view, '[aria-label="Centre"]'), "pointerdown");
    expect(view.state.doc.toString()).toContain("![[paste-abc.png|320]] <!-- context: align=center -->");
    expect(one(view, ".cm-lp-image-img")).toBe(img);
    expect(loads()).toBe(1);
    view.destroy();
  });

  test("a drag is drawn as it goes and written once", () => {
    const { view, edits } = mount();
    at(one(view, ".cm-lp-image-handle-e"), "pointerdown", 400);
    for (const x of [390, 350, 300]) at(window, "pointermove", x);
    expect(one(view, ".cm-lp-image").style.width).toBe("540px");
    expect(edits()).toBe(0);
    at(window, "pointerup", 300);
    expect(edits()).toBe(1);
    view.destroy();
  });

  test("a cancelled drag puts the size back and writes nothing", () => {
    const { view, edits } = mount(DOC.replace("]]", "|200]]"));
    at(one(view, ".cm-lp-image-handle-e"), "pointerdown", 400);
    at(window, "pointermove", 500);
    at(window, "pointercancel", 500);
    expect(one(view, ".cm-lp-image").style.width).toBe("200px");
    expect(edits()).toBe(0);
    view.destroy();
  });

  test("arrow keys go on resizing from the same handle", () => {
    const { view } = mount(DOC.replace("]]", "|200]]"));
    one(view, ".cm-lp-image-handle-e").focus();
    for (let press = 0; press < 2; press += 1) {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    }
    expect(view.state.doc.toString()).toContain("![[paste-abc.png|216]]");
    view.destroy();
  });
});

describe("alt text", () => {
  const open = (view: EditorView): HTMLInputElement => {
    pick(view);
    at(button(view, "Alt"), "pointerdown");
    return view.dom.querySelector<HTMLInputElement>(".cm-lp-image-alt-field")!;
  };

  test("Escape drops what was typed", () => {
    const { view } = mount();
    const field = open(view);
    field.value = "a tree";
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(view.state.doc.toString()).toBe(DOC);
    expect(view.dom.querySelector(".cm-lp-image-alt")).toBeNull();
    view.destroy();
  });

  test("a press on the bar keeps the words and does what it says", () => {
    const { view } = mount("![](a.png)\n\nmore\n");
    const field = open(view);
    field.value = "a tree";
    at(button(view, "M"), "pointerdown");
    const text = view.state.doc.toString();
    expect(text).toContain("a tree");
    expect(text).toContain("320");
    view.destroy();
  });

  test("a drag on a handle keeps the words too", () => {
    const { view } = mount("![[a.png]]\n\nmore\n");
    open(view).value = "a tree";
    at(one(view, ".cm-lp-image-handle-e"), "pointerdown", 400);
    at(window, "pointermove", 300);
    at(window, "pointerup", 300);
    expect(view.state.doc.toString()).toContain("a tree");
    expect(view.state.doc.toString()).toContain("540");
    view.destroy();
  });

  test("a press on a picture in another row keeps the words", () => {
    const { view } = mount("![[a.png]]\n\n![[b.png]]\n\nmore\n");
    open(view).value = "a tree";
    at(view.dom.querySelectorAll(".cm-lp-image")[1], "pointerdown");
    at(window, "pointerup");
    expect(view.state.doc.toString()).toContain("a tree");
    expect(view.dom.querySelectorAll(".cm-lp-image")[1].classList.contains("cm-lp-image-on")).toBe(true);
    view.destroy();
  });

  test("somebody else's edit to the line while it is open does not break the editor", () => {
    const { view } = mount();
    const field = open(view);
    field.value = "a tree";
    expect(() => view.dispatch({ changes: { from: 23, insert: "|300" } })).not.toThrow();
    expect(view.state.doc.toString()).toContain("![[paste-abc.png|300]]");
    view.destroy();
  });
});

describe("replacing a picture", () => {
  /** Press Replace on picture `index` of the note and choose a file; the upload stays open until it is answered. */
  const held = (doc: string) => {
    const answers: ((target: string) => void)[] = [];
    const { view } = mount(doc, () => new Promise((done) => answers.push((target) => done({ target }))));
    const replace = async (index: number): Promise<void> => {
      at(view.dom.querySelectorAll(".cm-lp-image")[index], "pointerdown", 4);
      at(window, "pointerup", 4);
      at(button(view, "Replace"), "pointerdown");
      const picker = view.dom.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(picker, "files", { value: [{ type: "image/png", arrayBuffer: async () => new ArrayBuffer(1) }] });
      picker.dispatchEvent(new Event("change"));
      await settle();
    };
    return { view, replace, answer: async (which: number, target: string) => { answers[which](target); await settle(); } };
  };

  test("two at once on one row both land", async () => {
    const { view, replace, answer } = held("![[a.png]] ![[b.png]]\n\nwords\n");
    await replace(0);
    await replace(1);
    await answer(0, "new-a.png");
    await answer(1, "new-b.png");
    expect(view.state.doc.toString()).toBe("![[new-a.png]] ![[new-b.png]]\n\nwords\n");
    view.destroy();
  });

  test("it lands on its own row after the note moved and the row was resized", async () => {
    const { view, replace, answer } = held("![[a.png]]\n\nwords\n\n![[a.png]]\n\nend\n");
    await replace(1);
    at(button(view, "M"), "pointerdown");
    view.dispatch({ changes: { from: 0, insert: "first\n\n" } });
    await answer(0, "new.png");
    expect(view.state.doc.toString()).toBe("first\n\n![[a.png]]\n\nwords\n\n![[new.png|320]]\n\nend\n");
    view.destroy();
  });

  test.each([
    ["a line typed in front of it", "\n", "\n![[new.png]]\n\nend\n"],
    ["a picture put in front of it", "![[c.png]]\n\n", "![[c.png]]\n\n![[new.png]]\n\nend\n"],
  ])("it stays with its picture after %s", async (_what, insert, after) => {
    const { view, replace, answer } = held("![[a.png]]\n\nend\n");
    await replace(0);
    view.dispatch({ changes: { from: 0, insert } });
    await answer(0, "new.png");
    expect(view.state.doc.toString()).toBe(after);
    view.destroy();
  });

  test.each([
    ["dropped beside it", "![[a.png]]\n\n![[b.png]]\n\nend\n", 1, 0, 0, "![[new.png]] ![[b.png]]\n\nend\n"],
    ["dragged off its row", "![[a.png]] ![[b.png]]\n\n![[c.png]]\n\nend\n", 0, 1, 1, "![[new.png]]\n\n![[c.png]] ![[b.png]]\n\nend\n"],
  ])("it lands with another picture %s meanwhile", async (_what, doc, source, index, onto, after) => {
    const { view, replace, answer } = held(doc);
    await replace(0);
    // jsdom has no pointer coordinates, so the drop is planned here as the widget plans it.
    const rows = imageRows(view.state);
    view.dispatch(planDrop(view.state, rows[source], index, rows[onto].from)!);
    await answer(0, "new.png");
    expect(view.state.doc.toString()).toBe(after);
    view.destroy();
  });

  test("another note put in the same editor is left alone", async () => {
    const { view, replace, answer } = held("![[a.png]]\n\nend\n");
    await replace(0);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "![[other.png]]\n\nnote two\n" } });
    await answer(0, "new.png");
    expect(view.state.doc.toString()).toBe("![[other.png]]\n\nnote two\n");
    view.destroy();
  });

  test.each([
    ["its neighbour", "![[a.png]] ![[b.png]]", 1, "![[new.png]]"],
    ["the picture itself, beside its double", "![[a.png]] ![[a.png]]", 0, "![[a.png]]"],
  ])("with the first picture on the row removed: %s", async (_what, row, asked, after) => {
    const { view, replace, answer } = held(`${row}\n\nend\n`);
    await replace(asked);
    pick(view);
    at(button(view, "Remove"), "pointerdown");
    await answer(0, "new.png");
    expect(view.state.doc.toString()).toBe(`${after}\n\nend\n`);
    view.destroy();
  });

  test("a picture removed meanwhile stays removed, and no other is touched", async () => {
    const { view, replace, answer } = held("![[a.png]]\n\n![[a.png]]\n\n![[a.png]]\n\nend\n");
    await replace(1);
    at(button(view, "Remove"), "pointerdown");
    await answer(0, "new.png");
    expect(view.state.doc.toString()).toBe("![[a.png]]\n\n![[a.png]]\n\nend\n");
    view.destroy();
  });
});

test("a row that changes size has the note measured again", () => {
  const seen: { row: Element; run: () => void }[] = [];
  const real = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(private readonly run: () => void) {}
    observe(row: Element): void {
      seen.push({ row, run: this.run });
    }
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  try {
    const { view } = mount();
    const { viewState } = view as unknown as { viewState: { mustMeasureContent: unknown } };
    // CodeMirror's own name for "the lines may have new heights": a rename has to fail here.
    expect(typeof viewState.mustMeasureContent).toBe("boolean");
    viewState.mustMeasureContent = false;
    seen.find(({ row }) => row === one(view, ".cm-lp-images"))!.run();
    expect(viewState.mustMeasureContent).toBe(true);
    view.destroy();
  } finally {
    globalThis.ResizeObserver = real;
  }
});

test("a press between two of the bar's buttons leaves the picture selected", () => {
  const { view } = mount();
  pick(view);
  // A press that is not prevented goes on to the mouse, and CodeMirror puts the caret in the note.
  const press = new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true });
  one(view, ".cm-lp-image-divider").dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  view.destroy();
});

test("the second half of a double press on a picture never lands on a button", () => {
  const { view } = mount();
  pick(view);
  // The bar came up under the pointer.
  at(button(view, "Remove"), "pointerdown", 4);
  expect(view.state.doc.toString()).toBe(DOC);
  // A press somewhere else on the bar is meant, however soon.
  at(button(view, "Remove"), "pointerdown", 200);
  expect(view.state.doc.toString()).toBe("words\n\nmore words\n");
  view.destroy();
});

test("a row has one bar observer, however often it is redrawn", () => {
  let live = 0;
  const real = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    constructor() {
      live += 1;
    }
    disconnect(): void {
      live -= 1;
    }
  } as unknown as typeof ResizeObserver;
  try {
    const { view } = mount();
    pick(view);
    // The row's own, the badge's and the bar's; each redraw has a badge of its own, let go with its figure.
    const before = live;
    for (const label of ["M", "S", "M"]) at(button(view, label), "pointerdown");
    expect(live - before).toBe(3);
    view.destroy();
  } finally {
    globalThis.ResizeObserver = real;
  }
});
