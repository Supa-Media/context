/**
 * @jest-environment jsdom
 */

/**
 * The press that closes a menu on the web, and where the focus goes after it.
 *
 * Driven through a real button with a real menu, because each fault was in the
 * two together: the menu closed on the way down and the button, or whatever
 * was under the thumb, acted on the way up.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DESKTOP, PHONE, ThemeProvider, web } from "./fixtures";

const RECT = { x: 100, y: 100, width: 80, height: 30 };
const ON_BUTTON = { x: 120, y: 110 };
const ELSEWHERE = { x: 300, y: 500 };

let root: Root;
let container: HTMLElement;
let under: number;
let picked: string[];

function Harness() {
  const [open, setOpen] = useState(false);
  return createElement(
    "div",
    null,
    createElement("button", { id: "control", onClick: () => setOpen(true) }, "Today"),
    createElement("button", { id: "under", onClick: () => (under += 1) }, "Delete"),
    createElement("input", { id: "field" }),
    open
      ? createElement(web.Menu<string>, {
          items: [
            { id: "a", label: "First" },
            { id: "b", label: "Second" },
          ],
          anchor: RECT,
          onSelect: (id: string) => {
            picked.push(id);
            if (id === "b") document.getElementById("field")!.focus();
          },
          onDismiss: () => setOpen(false),
        })
      : null,
  );
}

function mount(view: { width: number; height: number }) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: view.width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: view.height, configurable: true });
  window.dispatchEvent(new Event("resize"));
  act(() => root.render(createElement(ThemeProvider, { scheme: "light", children: createElement(Harness) })));
}

const byId = (id: string) => document.getElementById(id)!;
const row = (id: string) => document.querySelector<HTMLElement>(`[data-testid="menu-item-${id}"]`)!;
const isOpen = () => document.querySelector('[data-testid="menu-root"]') !== null;

/** One event of a press, as the browser sends it, each in its own `act` so the menu has gone before the next. */
function send(node: Element, type: string, at: { x: number; y: number }, button = 0): boolean {
  let through = true;
  act(() => {
    through = node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button }));
  });
  return through;
}

/** Down, focus as a browser moves it, up, click. */
function press(node: HTMLElement, at: { x: number; y: number }) {
  send(node, "pointerdown", at);
  if (send(node, "mousedown", at)) {
    act(() => {
      const takes = node.closest<HTMLElement>("button, input, [tabindex]");
      if (takes !== null) takes.focus();
      else (document.activeElement as HTMLElement | null)?.blur();
    });
  }
  send(node, "pointerup", at);
  send(node, "mouseup", at);
  send(node, "click", at);
}

beforeEach(() => {
  under = 0;
  picked = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  // Nothing of one test's press is left to take the next test's.
  document.dispatchEvent(new Event("pointercancel"));
});

for (const [name, view] of [
  ["computer", DESKTOP],
  ["phone", PHONE],
] as const) {
  describe(`on a ${name}`, () => {
    test("pressing the control again closes its menu, and once more opens it", () => {
      mount(view);
      press(byId("control"), ON_BUTTON);
      expect(isOpen()).toBe(true);
      press(byId("control"), ON_BUTTON);
      expect(isOpen()).toBe(false);
      press(byId("control"), ON_BUTTON);
      expect(isOpen()).toBe(true);
    });

    test("a choice made by pointing leaves the focus on the control", () => {
      mount(view);
      press(byId("control"), ON_BUTTON);
      press(row("a"), { x: 110, y: 150 });
      expect(picked).toEqual(["a"]);
      expect(isOpen()).toBe(false);
      expect(document.activeElement).toBe(byId("control"));
    });

    test("a choice that moves the focus itself keeps it where it put it", () => {
      mount(view);
      press(byId("control"), ON_BUTTON);
      press(row("b"), { x: 110, y: 180 });
      expect(document.activeElement).toBe(byId("field"));
    });
  });
}

describe("a press outside", () => {
  test("on a phone only closes the menu; the next one presses", () => {
    mount(PHONE);
    press(byId("control"), ON_BUTTON);
    press(byId("under"), ELSEWHERE);
    expect(isOpen()).toBe(false);
    expect(under).toBe(0);
    press(byId("under"), ELSEWHERE);
    expect(under).toBe(1);
  });

  test("on a phone does not put the caret in a field", () => {
    mount(PHONE);
    press(byId("control"), ON_BUTTON);
    press(byId("field"), ELSEWHERE);
    expect(document.activeElement).not.toBe(byId("field"));
  });

  test("on a computer closes the menu and does its own work", () => {
    mount(DESKTOP);
    press(byId("control"), ON_BUTTON);
    press(byId("under"), ELSEWHERE);
    expect(isOpen()).toBe(false);
    expect(under).toBe(1);
  });
});

describe("a press that closed a menu and sent no click", () => {
  const closeWithNoClick = () => {
    mount(PHONE);
    press(byId("control"), ON_BUTTON);
    send(byId("under"), "pointerdown", ELSEWHERE);
    expect(isOpen()).toBe(false);
  };

  test("takes nothing from the next press, a key, or a click after a cancelled scroll", () => {
    closeWithNoClick();
    send(byId("under"), "pointercancel", ELSEWHERE);
    send(byId("under"), "click", ELSEWHERE);
    expect(under).toBe(1);

    press(byId("control"), ON_BUTTON);
    send(byId("under"), "pointerdown", ELSEWHERE);
    act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    send(byId("under"), "click", ELSEWHERE);
    expect(under).toBe(2);
  });

  test("takes nothing from the next mouse press, where no pointer event says so", () => {
    mount(PHONE);
    press(byId("control"), ON_BUTTON);
    send(byId("under"), "mousedown", ELSEWHERE);
    expect(isOpen()).toBe(false);
    send(byId("under"), "mousedown", ELSEWHERE);
    send(byId("under"), "click", ELSEWHERE);
    expect(under).toBe(1);
  });

  test("lets go a moment after the finger lifts", () => {
    jest.useFakeTimers();
    try {
      closeWithNoClick();
      send(byId("under"), "pointerup", ELSEWHERE);
      act(() => void jest.advanceTimersByTime(600));
      send(byId("under"), "click", ELSEWHERE);
      expect(under).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test("a right press is not taken", () => {
    mount(PHONE);
    press(byId("control"), ON_BUTTON);
    send(byId("under"), "pointerdown", ELSEWHERE, 2);
    send(byId("under"), "click", ELSEWHERE);
    expect(under).toBe(1);
  });
});
