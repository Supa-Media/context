/**
 * @jest-environment jsdom
 */

/**
 * A POPUP LEAVES AT THE QUICK SPEED, AND THE APP DOES NOT WAIT (UI guide, section 6).
 *
 * The real menu, question or Undo line is gone the moment it is closed, as it
 * always was. What fades, at the quick speed, is a copy (`leaveBehind`): it takes no
 * press, has no role, name or test id, and removes itself. A menu whose item
 * was chosen leaves nothing, so what the choice opens arrives alone. With
 * reduced motion nothing is left behind at all.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Dialog } from "../features/design/components/Dialog";
import { Menu } from "../features/design/components/Menu.web";
import { ToastHost } from "../features/design/components/Toast";
import { arriveAlone, leaveBehind } from "../features/design/leaving.web";
import { ThemeProvider } from "../features/design/theme";
import { motion } from "../features/design/tokens/motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Played = { on: Element; frames: Keyframe[]; timing: KeyframeAnimationOptions };
let played: Played[] = [];
let reduce = false;

beforeEach(() => {
  played = [];
  reduce = false;
  jest.useFakeTimers();
  // jsdom has neither; a browser has both.
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: reduce && query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) {
    played.push({ on: this, frames, timing });
    return {};
  };
  // jsdom lays nothing out, and a popup with no size leaves nothing.
  jest.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 300, height: 120, right: 310, bottom: 140, x: 10, y: 20, toJSON: () => ({}) });
});

let root: Root | null = null;
afterEach(() => {
  if (root !== null) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function show(element: ReactElement | null): void {
  if (root === null) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => root!.render(createElement(ThemeProvider, null, element)));
}
const copies = () => [...document.querySelectorAll<HTMLElement>("[inert]")];

describe("leaveBehind", () => {
  test("leaves a copy that nothing can press, name or find, fades it at the quick speed, and removes it", () => {
    const popup = document.createElement("div");
    popup.setAttribute("role", "menu");
    popup.setAttribute("data-testid", "menu-root");
    popup.setAttribute("aria-label", "Actions");
    popup.innerHTML = '<button id="go" tabindex="0" data-testid="menu-item-open" role="menuitem">Open</button><input /><input type="password" />';
    document.body.appendChild(popup);
    popup.querySelector("input")!.value = "typed";
    popup.querySelector<HTMLInputElement>('input[type="password"]')!.value = "a secret";
    popup.style.width = "276.14px";

    leaveBehind(popup, { to: "scale(.94)" });
    popup.remove();

    const [copy] = copies();
    expect(copy).toBeDefined();
    expect(copy!.textContent).toBe("Open");
    expect(copy!.querySelector("input")!.value).toBe("typed");
    // A secret is never copied into the picture.
    expect(copy!.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("");
    expect(copy!.getAttribute("aria-hidden")).toBe("true");
    expect(copy!.style.pointerEvents).toBe("none");
    // Sized to the fraction the browser laid it out at, not to a rounded whole.
    expect(copy!.style.width).toBe("276.14px");
    const marked = "[role], [data-testid], [id], [tabindex], [aria-label]";
    expect(copy!.matches(marked) || copy!.querySelector(marked) !== null).toBe(false);
    expect(played).toHaveLength(1);
    expect(played[0]!.timing).toMatchObject({ duration: motion.quickMs, easing: motion.ease });
    expect(played[0]!.frames.at(-1)).toMatchObject({ opacity: 0, transform: "scale(.94)" });

    act(() => void jest.advanceTimersByTime(motion.quickMs));
    expect(copies()).toHaveLength(0);
  });

  test("leaves nothing when the viewer asked for reduced motion", () => {
    reduce = true;
    const popup = document.createElement("div");
    document.body.appendChild(popup);
    leaveBehind(popup);
    expect(copies()).toHaveLength(0);
    expect(played).toHaveLength(0);
  });
});

describe("a menu", () => {
  const menu = (onSelect: () => void, onDismiss: () => void) =>
    createElement(Menu, { items: [{ id: "open", label: "Open" }], anchor: { x: 200, y: 40 }, onSelect, onDismiss } as never);

  test("dismissed, it shrinks back toward its button at the quick speed, and the dimmed page clears with it", () => {
    // jsdom's window has no width, so this is the phone's menu: the page behind it is stepped back. It has a height
    // here, so the menu has room to open down from its button.
    Object.defineProperty(document.documentElement, "clientHeight", { value: 800, configurable: true });
    act(() => void window.dispatchEvent(new Event("resize")));
    show(menu(() => {}, () => {}));
    expect(document.querySelector('[data-testid="menu-root"]')).not.toBeNull();
    show(null);
    expect(document.querySelector('[data-testid="menu-root"]')).toBeNull();
    expect(copies().map((copy) => copy.textContent)).toEqual(["", "Open"]);
    expect(played.map((each) => each.frames.at(-1))).toEqual([
      expect.objectContaining({ opacity: 0, transform: "none" }),
      expect.objectContaining({ opacity: 0, transform: "scale(.94) translateY(-6px)" }),
    ]);
  });

  test("the next menu arrives alone: the one still fading goes at once, and the page's veil finishes", () => {
    show(menu(() => {}, () => {}));
    show(null);
    expect(copies().map((copy) => copy.textContent)).toEqual(["", "Open"]);
    show(menu(() => {}, () => {}));
    expect(copies().map((copy) => copy.textContent)).toEqual([""]);
    expect(document.querySelectorAll('[data-testid="menu-root"]')).toHaveLength(1);
  });

  test("with an item chosen, it leaves at once, and the page steps forward at the quick speed instead of snapping", () => {
    show(menu(() => {}, () => show(null)));
    act(() => (document.querySelector('[data-testid="menu-item-open"]') as HTMLElement).click());
    expect(document.querySelector('[data-testid="menu-root"]')).toBeNull();
    // Only the veil is left, and nothing is written on it.
    expect(copies().map((copy) => copy.textContent)).toEqual([""]);
    expect(played).toHaveLength(1);
    expect(played[0]!.timing.duration).toBe(motion.quickMs);
  });
});

describe("a question", () => {
  test("answered, the dimming fades and its card settles back, at the quick speed", () => {
    show(createElement(Dialog, { title: "Archive this note?", onClose: () => {}, children: null }));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    show(null);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(copies()).toHaveLength(1);
    expect(copies()[0]!.textContent).toContain("Archive this note?");
    expect(played.map((each) => each.frames.at(-1))).toEqual([
      expect.objectContaining({ opacity: 0 }),
      expect.objectContaining({ transform: "translateY(8px) scale(.98)" }),
    ]);
    expect(played.every((each) => each.timing.duration === motion.quickMs)).toBe(true);
  });

  test("the next question finds the page already dimmed, and a menu arriving leaves an Undo line alone", () => {
    show(createElement(Dialog, { title: "Archive this note?", onClose: () => {}, children: null }));
    show(null);
    const line = document.createElement("div");
    line.textContent = "Moved note.md";
    document.body.appendChild(line);
    leaveBehind(line, { layer: "line" });
    expect(copies()).toHaveLength(2);
    // What a question asks as it arrives: how much of the last one's dimming is left? (All of it: nothing has
    // faded under jest.) Nothing dimmed is left the second time.
    expect(arriveAlone("popup")).toBe(1);
    expect(copies().map((copy) => copy.textContent)).toEqual(["Moved note.md"]);
    expect(arriveAlone("popup")).toBeNull();
  });
});

describe("a menu arriving over a question that is still leaving", () => {
  test("takes away its card and lets its dimming finish, so the page does not jump bright", () => {
    show(createElement(Dialog, { title: "Archive this note?", onClose: () => {}, children: null }));
    show(null);
    expect(copies()[0]!.textContent).toContain("Archive this note?");
    show(createElement(Menu, { items: [{ id: "open", label: "Open" }], anchor: { x: 200, y: 40 }, onSelect: () => {}, onDismiss: () => {} } as never));
    // The dimming is still there, with nothing written on it; a question arriving later would not clear it either.
    expect(copies().map((copy) => copy.textContent)).toEqual([""]);
    expect(arriveAlone("popup")).toBeNull();
    expect(copies()).toHaveLength(1);
    act(() => void jest.advanceTimersByTime(motion.quickMs));
    expect(copies()).toHaveLength(0);
  });
});

describe("the Undo line", () => {
  test("taken away, it fades at the quick speed", () => {
    const line = { id: "moved", message: "Moved note.md", undo: () => {} };
    show(createElement(ToastHost, { toasts: [line], onDismiss: () => {} }));
    show(createElement(ToastHost, { toasts: [], onDismiss: () => {} }));
    expect(document.querySelector('[data-testid="toast-moved"]')).toBeNull();
    expect(copies().map((copy) => copy.textContent)).toEqual([expect.stringContaining("Moved note.md")]);
    expect(played[0]!.timing).toMatchObject({ duration: motion.quickMs });
    // It sinks the 8 it rose.
    expect(played[0]!.frames.at(-1)).toMatchObject({ opacity: 0, transform: "translateY(8px)" });
  });

  test("a line arriving where one is still fading takes its place at once", () => {
    show(createElement(ToastHost, { toasts: [{ id: "moved", message: "Moved note.md", undo: () => {} }], onDismiss: () => {} }));
    show(createElement(ToastHost, { toasts: [{ id: "archived", message: "Archived note.md", undo: () => {} }], onDismiss: () => {} }));
    expect(copies()).toHaveLength(0);
    expect(document.querySelector('[data-testid="toast-archived"]')).not.toBeNull();
  });
});
