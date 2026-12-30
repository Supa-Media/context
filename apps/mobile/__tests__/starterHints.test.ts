/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

/*
  A starter note's empty-item hint and the Ask Tex button (SUPA-205,
  projects/context-starter-notes).

  A web sign-up's "What I'm working on" opens with one empty task line and
  "People" with one empty list line. While that line is empty the editor draws
  a muted hint in it, and the first letter typed takes it away; the hint is
  never in the file. The "Ask Tex" starter carries one main button that opens
  Tex in the side panel, the way the rail's Tex button does.

  The button sits under the note's first paragraph, so the sentence is read
  first: on the web in a box the editor keeps there (`starterAskSlot.ts`), on
  native after its content-sized editor. A starter note with only its mark has
  no chips box, which put a second gap between its plain line and its text.

  SABOTAGE (checked): `emptyStarterItem` answering any empty item, even with
  other items in the list, fails "a second item takes the hint away"; the
  button pressing nothing fails both "pressing it" tests; the box placed at
  the paragraph's start fails both "place in the web editor" tests; the note
  handing its editor no Ask Tex host fails the four button tests; chips kept
  on a starter note with only its mark fails "no chips box".
*/

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (href: string) => mockPush(href) } }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
/* The editor as a fake that records what the note asks it to draw, as `noteAccessory.test.ts` does. */
const mockItemHints: (string | null)[] = [];
/* The hosts the note handed its editor, last render first: where the chips and the Ask Tex button are drawn. */
const mockHosts: { property: HTMLElement | null; ask: HTMLElement | null }[] = [];
jest.mock("../features/console/files/LiveEditor", () => ({
  LiveEditor: (props: {
    controls?: (api: unknown) => void;
    propertyHost?: HTMLElement | null;
    starterAskHost?: HTMLElement | null;
  }) => {
    const { createElement: make, useEffect } = require("react") as typeof import("react");
    useEffect(() => {
      props.controls?.({
        titleHint: () => {},
        itemHint: (text: string | null) => {
          mockItemHints.push(text);
        },
      });
    }, []);
    mockHosts.unshift({ property: props.propertyHost ?? null, ask: props.starterAskHost ?? null });
    // The web editor keeps the Ask Tex host in a box under the first paragraph (`starterAskSlot.ts`).
    const ask = props.starterAskHost ?? null;
    return make("div", {
      "data-testid": "mock-editor",
      ref: (box: HTMLElement | null) => {
        if (box !== null && ask !== null && ask.parentElement !== box) box.appendChild(ask);
      },
    });
  },
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { renderStarter, PLACEHOLDER, ASK_BUTTON } from "@context/shared/src/starterNotes.cjs";

const { NoteEditor } =
  require("../features/console/files/NoteEditor") as typeof import("../features/console/files/NoteEditor");
const { emptyEditor } =
  require("../features/console/files/editor") as typeof import("../features/console/files/editor");
const { starterAskSlot, showStarterAskSlot, starterAskSlotAt } =
  require("../features/console/files/liveEditorWeb/starterAskSlot") as typeof import("../features/console/files/liveEditorWeb/starterAskSlot");
const { editorExtensions, runCommand } =
  require("../features/console/files/editorSetup") as typeof import("../features/console/files/editorSetup");
const { starterItemPlaceholder, isAskStarter } =
  require("../features/console/files/noteEditor/starterLine") as typeof import("../features/console/files/noteEditor/starterLine");
const { FrameContext, useFrame } =
  require("../features/app/appFrame/context") as typeof import("../features/app/appFrame/context");
const { useAsideChoice, forgetAsideChoice } =
  require("../features/console/aside/asideChoice") as typeof import("../features/console/aside/asideChoice");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WORK = "What I'm working on.md";
const PEOPLE = "People.md";
const ASK = "Ask Tex.md";

const roots: (() => void)[] = [];
beforeEach(() => {
  mockItemHints.length = 0;
  mockHosts.length = 0;
  mockPush.mockClear();
  forgetAsideChoice();
});
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

function editor(doc: string, more: import("@codemirror/state").Extension[] = []): EditorView {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: editorExtensions({
        editable: true,
        editableCompartment: new Compartment(),
        handlers: { current: { onChange: () => {}, onSave: () => {} } },
      }).concat(more),
    }),
  });
  roots.push(() => view.destroy());
  return view;
}

const hint = (view: EditorView) => view.contentDOM.querySelector(".cm-starter-item-hint")?.textContent ?? null;

describe("which notes get a hint", () => {
  test("a web starter's work and people notes, and nothing else", () => {
    expect(starterItemPlaceholder(renderStarter("work", "web"), WORK)).toBe(PLACEHOLDER.work);
    expect(starterItemPlaceholder(renderStarter("people", "web"), PEOPLE)).toBe(PLACEHOLDER.people);
    // As the store saves it: CRLF line ends and its created/modified dates.
    const stored = (text: string) => text.replace("---\n", "---\ncreated: 2026-12-09\nmodified: 2026-12-09\n").replace(/\n/g, "\r\n");
    expect(starterItemPlaceholder(stored(renderStarter("work", "web")), WORK)).toBe(PLACEHOLDER.work);
    expect(isAskStarter(stored(renderStarter("ask", "tex")), ASK)).toBe(true);
    expect(starterItemPlaceholder(renderStarter("ask", "web"), ASK)).toBeNull();
    // A Tex starter is filled from its person's chats; a note at that path without the mark is somebody's own.
    expect(starterItemPlaceholder(renderStarter("work", "tex"), WORK)).toBeNull();
    expect(starterItemPlaceholder("Put what is on your plate here.\n\n- [ ] \n", WORK)).toBeNull();
    // Moved out of the root, it is no longer the starter the hint belongs to.
    expect(starterItemPlaceholder(renderStarter("work", "web"), `projects/${WORK}`)).toBeNull();
    expect(starterItemPlaceholder(renderStarter("work", "web"), null)).toBeNull();
  });

  test("the Ask Tex button belongs to the Ask Tex starter alone", () => {
    expect(isAskStarter(renderStarter("ask", "web"), ASK)).toBe(true);
    expect(isAskStarter(renderStarter("ask", "tex"), ASK)).toBe(true);
    expect(isAskStarter(renderStarter("work", "web"), WORK)).toBe(false);
    expect(isAskStarter("Ask Tex anything.\n", ASK)).toBe(false);
  });
});

describe("the hint in the editor", () => {
  for (const [id, path] of [
    ["work", WORK],
    ["people", PEOPLE],
  ] as const) {
    test(`a web ${id} starter draws its hint in the empty item, and writes nothing`, () => {
      const file = renderStarter(id, "web");
      const view = editor(file);
      expect(hint(view)).toBeNull();
      runCommand(view, { name: "itemHint", text: starterItemPlaceholder(file, path) });
      expect(hint(view)).toBe(PLACEHOLDER[id]);
      expect(view.state.doc.toString()).toBe(file);
    });
  }

  test("the first letter typed takes the hint away; emptying the line brings it back", () => {
    const file = renderStarter("work", "web");
    const view = editor(file);
    runCommand(view, { name: "itemHint", text: PLACEHOLDER.work });
    const end = view.state.doc.length - 1;
    view.dispatch({ changes: { from: end, insert: "P" } });
    expect(hint(view)).toBeNull();
    expect(view.state.doc.toString()).toBe(file.replace("- [ ] \n", "- [ ] P\n"));
    view.dispatch({ changes: { from: end, to: end + 1, insert: "" } });
    expect(hint(view)).toBe(PLACEHOLDER.work);
  });

  test("a second item takes the hint away", () => {
    const view = editor(`${renderStarter("people", "web")}- Ada, runs the bake sale\n`);
    runCommand(view, { name: "itemHint", text: PLACEHOLDER.people });
    expect(hint(view)).toBeNull();
  });

  test("no hint is drawn when the note asks for none", () => {
    const view = editor("Somebody's own list.\n\n- \n");
    runCommand(view, { name: "itemHint", text: null });
    expect(hint(view)).toBeNull();
  });
});

describe("the Ask Tex button's place in the web editor", () => {
  test("its box comes after the paragraph's text, so the sentence is read first", () => {
    const file = renderStarter("ask", "tex");
    const view = editor(file, [starterAskSlot()]);
    const host = document.createElement("div");
    host.textContent = ASK_BUTTON;
    act(() => showStarterAskSlot(view, host));
    const paragraph = [...view.contentDOM.querySelectorAll(".cm-line")].find((line) =>
      (line.textContent ?? "").startsWith("Ask Tex anything"),
    )!;
    expect(paragraph).toBeDefined();
    expect(host.parentElement?.className).toBe("cm-lp-starter-ask-slot");
    expect(paragraph.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Right under it: nothing of the note's text between the paragraph and the box.
    expect(paragraph.nextElementSibling).toBe(host.parentElement);
    // Drawn, never written.
    expect(view.state.doc.toString()).toBe(file);
    act(() => showStarterAskSlot(view, null));
    expect(host.parentElement).toBeNull();
  });

  test("past the front matter and a title, at the end of a wrapped paragraph", () => {
    const at = (doc: string) => starterAskSlotAt(EditorState.create({ doc }));
    const file = "---\nstarter: tex\n---\n# Ask Tex\n\nFirst line\nsecond line\n\n- an item\n";
    expect(file.slice(0, at(file)).endsWith("second line")).toBe(true);
    expect(at("---\nstarter: tex\n---\n")).toBe("---\nstarter: tex\n---\n".length);
  });
});

function mount(path: string, file: string, width = 1440) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 956, configurable: true });
  window.dispatchEvent(new Event("resize"));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const onChange = jest.fn();
  const toggleAside = jest.fn();
  const setAsideFolded = jest.fn();
  const seen = { tab: "" };
  function Framed() {
    const base = useFrame();
    const [tab] = useAsideChoice();
    seen.tab = tab;
    return createElement(
      FrameContext.Provider,
      { value: { ...base, state: { ...base.state, asideOpen: false }, toggleAside, setAsideFolded } },
      createElement(NoteEditor, {
        state: { ...emptyEditor, status: "clean", path, baseline: file, draft: file },
        canEdit: true,
        onChange: onChange as (text: string) => void,
        onSave: jest.fn() as () => void,
        onDiscard: jest.fn() as () => void,
        onUseTheirs: jest.fn() as () => void,
        onKeepMine: jest.fn() as () => void,
      }),
    );
  }
  act(() => root.render(createElement(Framed)));
  const find = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  return { find, onChange, toggleAside, setAsideFolded, seen };
}

describe("the note editor", () => {
  test("a web starter asks its editor for the hint; nothing is written to the file", () => {
    const { onChange } = mount(WORK, renderStarter("work", "web"));
    expect(mockItemHints.at(-1)).toBe(PLACEHOLDER.work);
    expect(onChange).not.toHaveBeenCalled();
  });

  test("an ordinary note asks for none", () => {
    mount(WORK, "Put what is on your plate this week here.\n\n- [ ] \n");
    expect(mockItemHints.every((text) => text === null)).toBe(true);
  });

  test("the Ask Tex button is drawn in the editor's box under the paragraph, not over the editor", () => {
    const { find } = mount(ASK, renderStarter("ask", "tex"));
    const button = find("note-starter-ask-button")!;
    expect(mockHosts[0]!.ask).not.toBeNull();
    expect(mockHosts[0]!.ask!.contains(button)).toBe(true);
    expect(find("mock-editor")!.contains(button)).toBe(true);
    // The plain line is in the other box, under the title, so it still reads first.
    expect(mockHosts[0]!.property!.querySelector('[data-testid="note-starter-line"]')).not.toBeNull();
    expect(mockHosts[0]!.property!.contains(button)).toBe(false);
  });

  test("a starter note with only its mark has its line in the box under the title, and no chips", () => {
    mount(ASK, renderStarter("ask", "tex"));
    expect(mockHosts[0]!.property!.children).toHaveLength(1);
    expect(mockHosts[0]!.property!.textContent).toBe("Starter note");
    mount(WORK, "---\nstatus: open\n---\nPut what is on your plate here.\n");
    expect(mockHosts[0]!.property).not.toBeNull();
    expect(mockHosts[0]!.ask).toBeNull();
  });

  test("the Ask Tex button shows only on the Ask Tex starter", () => {
    expect(mount(ASK, renderStarter("ask", "web")).find("note-starter-ask-button")?.textContent).toBe(ASK_BUTTON);
    expect(mount(WORK, renderStarter("work", "web")).find("note-starter-ask-button")).toBeNull();
    expect(mount(ASK, "Ask Tex anything about your notes.\n").find("note-starter-ask-button")).toBeNull();
  });

  test("pressing it opens Tex in the side panel, as the rail's Tex button does", () => {
    const { find, toggleAside, seen } = mount(ASK, renderStarter("ask", "tex"));
    act(() => find("note-starter-ask-button")!.click());
    expect(seen.tab).toBe("tex");
    expect(toggleAside).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  test("on a phone, with no side panel, it opens Tex's own page", () => {
    const { find, toggleAside } = mount(ASK, renderStarter("ask", "web"), 390);
    act(() => find("note-starter-ask-button")!.click());
    expect(mockPush).toHaveBeenCalledWith("/tex");
    expect(toggleAside).not.toHaveBeenCalled();
  });
});
