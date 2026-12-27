/**
 * @jest-environment jsdom
 */

/**
 * Where the keyboard is after a box closes (`design/components/FocusReturn`).
 *
 * Closer's keyboard check of the app (2026-12): closing search, Rename or New
 * folder left the focus on the page's body, so the next Tab started from the
 * top of the app and typing went nowhere.
 *
 * The real boxes, opened from a real control: the fault was in what order the
 * browser's modal, the field's `autoFocus` and the closing ran, and a stand-in
 * for any of them would have passed.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { Dialog as Asked } from "../features/console/files/actions";
import type { TreeRow } from "../features/console/files/tree";
import { renamedPath } from "../features/console/files/paths";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const { Palette } = require("../features/design/components/Palette") as typeof import("../features/design/components/Palette");
const { Dialog } = require("../features/design/components/Dialog") as typeof import("../features/design/components/Dialog");
const { FileTree } = require("../features/console/files/FileTree") as typeof import("../features/console/files/FileTree");
const { ExplorerDialogs } =
  require("../features/console/files/explorer/ExplorerDialogs") as typeof import("../features/console/files/explorer/ExplorerDialogs");
const { ThemeProvider } = require("../features/design/theme") as typeof import("../features/design/theme");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIDE = 1280;
const PHONE = 390;

let unmount: (() => void) | null = null;

function size(width: number) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 844, configurable: true });
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  window.dispatchEvent(new Event("resize"));
}

beforeEach(() => size(WIDE));

afterEach(() => {
  unmount?.();
  unmount = null;
  document.body.innerHTML = "";
});

function draw(node: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  unmount = () => act(() => root.unmount());
  act(() => root.render(createElement(ThemeProvider, { scheme: "light", children: node })));
}

/** What a page has: a control or a text to be in, and whatever box is open over it. */
let show: (box: ReactNode) => void = () => {};
function Page({ tag }: { tag: "button" | "textarea" }) {
  const [box, setBox] = useState<ReactNode>(null);
  show = (next) => act(() => setBox(next));
  return createElement("div", null, createElement(tag, { id: "here" }), box);
}

const at = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const focus = (node: HTMLElement) => act(() => node.focus());
const press = (node: HTMLElement) => act(() => node.click());

function search(props: Partial<Parameters<typeof Palette>[0]> = {}) {
  return createElement(Palette, {
    items: [{ id: "a/plan.md", label: "plan.md", kind: "note" }],
    placeholder: "Search",
    onChoose: () => {},
    onDismiss: () => {},
    ...props,
  } as Parameters<typeof Palette>[0]);
}

describe("closing search", () => {
  test("gives the focus back to the control it was opened from", () => {
    draw(createElement(Page, { tag: "button" }));
    focus(at("#here"));
    show(search());
    expect(document.activeElement).toBe(at('[data-testid="palette-input"]'));
    show(null);
    expect(document.activeElement).toBe(at("#here"));
  });

  test("gives it back to the text somebody was writing", () => {
    draw(createElement(Page, { tag: "textarea" }));
    focus(at("#here"));
    show(search());
    show(null);
    expect(document.activeElement).toBe(at("#here"));
  });

  test("on a phone the text is left alone, so the keyboard does not come back up", () => {
    size(PHONE);
    draw(createElement(Page, { tag: "textarea" }));
    focus(at("#here"));
    show(search());
    expect(at('[data-testid="palette-sheet"]')).not.toBeNull();
    show(null);
    expect(document.activeElement).toBe(document.body);
  });

  test("on a phone a control still gets it back", () => {
    size(PHONE);
    draw(createElement(Page, { tag: "button" }));
    focus(at("#here"));
    show(search());
    show(null);
    expect(document.activeElement).toBe(at("#here"));
  });

  test("by opening a result, no key can land in the note being left", () => {
    draw(createElement(Page, { tag: "textarea" }));
    focus(at("#here"));
    show(search({ onChoose: () => show(null) }));
    press(at('[data-testid="palette-row-0"]'));
    expect(document.querySelector('[data-testid="palette-input"]')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

describe("closing a dialog", () => {
  const box = (title: string) =>
    createElement(Dialog, { key: title, title, onClose: () => {}, children: createElement("input", { autoFocus: true, id: title }) });

  test("focus that a choice has already moved is left where it is", () => {
    draw(createElement(Page, { tag: "button" }));
    focus(at("#here"));
    show(box("one"));
    show(createElement("input", { key: "next", autoFocus: true, id: "next" }));
    expect(document.activeElement).toBe(at("#next"));
  });

  test("a second dialog that takes over from the first goes back to where the first was opened", () => {
    draw(createElement(Page, { tag: "button" }));
    focus(at("#here"));
    show(box("one"));
    show(box("two"));
    expect(document.activeElement).toBe(at("#two"));
    show(null);
    expect(document.activeElement).toBe(at("#here"));
  });
});

/** The tree and its dialogs, with a rename drawn at once as the app draws it. */
function Files({ names }: { names: string[] }) {
  const [paths, setPaths] = useState(names);
  const [dialog, setDialog] = useState<Asked>(null);
  ask = (next) => act(() => setDialog(next));
  const files = {
    canEdit: true,
    shares: [],
    listings: {},
    rename: (path: string, name: string) =>
      setPaths((all) => all.map((one) => (one === path ? renamedPath(path, name) : one)).sort()),
    createFolder: () => {},
  } as unknown as FileBrowser;
  return createElement(
    "div",
    null,
    createElement(FileTree, { rows: paths.map(rowOf), onSelect: () => {}, onToggle: () => {}, onMenu: () => {} }),
    createElement(ExplorerDialogs, { files, dialog, onClose: () => setDialog(null) }),
  );
}
let ask: (dialog: Asked) => void = () => {};

function rowOf(path: string): TreeRow {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return { kind: "file", key: path, path, name, label: name, depth: 0, expanded: false, selected: false, markerIsDefault: false, readOnly: false };
}

const row = (path: string) => at(`[data-row-path="${path}"] [tabindex="0"], [data-row-path="${path}"] button`);
const rowAt = (index: number) => document.querySelectorAll<HTMLElement>('[draggable] [tabindex="0"], [draggable] button')[index]!;

function type(value: string) {
  const field = document.activeElement as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const button = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"] button, [role="dialog"] [role="button"]')].find((one) => one.textContent === label)!;

describe("Rename and New folder", () => {
  test("cancelling Rename goes back to the row", () => {
    draw(createElement(Files, { names: ["a.md", "b.md"] }));
    focus(rowAt(1));
    const before = document.activeElement;
    ask({ kind: "rename", path: "b.md" });
    expect(document.activeElement!.tagName).toBe("INPUT");
    press(button("Cancel"));
    expect(document.activeElement).toBe(before);
  });

  test("a renamed row keeps the focus, in its new place in the list", () => {
    draw(createElement(Files, { names: ["a.md", "b.md", "c.md"] }));
    focus(rowAt(0));
    ask({ kind: "rename", path: "a.md" });
    type("z");
    press(button("Rename"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(row("z.md"));
  });

  test("cancelling New folder goes back to where it was asked for", () => {
    draw(createElement(Files, { names: ["a.md"] }));
    focus(rowAt(0));
    const before = document.activeElement;
    ask({ kind: "newFolder", folder: "" } as Asked);
    expect(document.activeElement!.tagName).toBe("INPUT");
    press(button("Cancel"));
    expect(document.activeElement).toBe(before);
  });
});

test("a rename puts a note under its name with the extension, and anything else under the name as typed", () => {
  expect(renamedPath("a/plan.md", "Budget")).toBe("a/Budget.md");
  expect(renamedPath("plan.md", " Budget.md ")).toBe("Budget.md");
  expect(renamedPath("a/b", " c ")).toBe("a/c");
});
