/**
 * @jest-environment jsdom
 */

/**
 * ONE BUTTON (the owner, 2026-12-08, 11:33 PM ET): a regular button with 10
 * corners at every size; the main action solid Tex blue on paper; every other
 * action the same button as a 1px outline with no fill.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function widthIs(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

const roots: (() => void)[] = [];
beforeEach(() => widthIs(1440));
afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
});

function mount(element: ReactElement): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  roots.push(() => root.unmount());
  return container;
}

const byTestId = (id: string) => {
  const node = document.querySelector(`[data-testid='${id}']`) as HTMLElement | null;
  if (node === null) throw new Error(`no ${id}`);
  return node;
};
const css = (node: HTMLElement) => getComputedStyle(node);
const px = (n: number) => `${n}px`;

import { Button } from "../features/design/components/Button";
import { lightColors as lightPalette } from "../features/design/tokens/colors";
import { radii } from "../features/design/tokens";

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

describe("Button, the owner's 11:33 PM pick", () => {
  test.each(["sm", "md", "lg"] as const)("%s has 10 corners", (size) => {
    mount(createElement(Button, { kind: "primary", size, label: "Save", onPress: () => {}, testID: "b" }));
    expect(css(byTestId("b")).borderTopLeftRadius).toBe(px(radii.control));
  });

  test("the main action is solid Tex blue on paper", () => {
    mount(createElement(Button, { kind: "primary", label: "Invite people", onPress: () => {}, testID: "b" }));
    expect(css(byTestId("b")).backgroundColor).toBe(rgb(lightPalette.accent));
  });

  test("every other action is a 1px outline with no fill", () => {
    mount(createElement(Button, { kind: "quiet", label: "Copy link", onPress: () => {}, testID: "b" }));
    const b = css(byTestId("b"));
    expect(["rgba(0, 0, 0, 0)", "transparent"]).toContain(b.backgroundColor);
    expect(b.borderTopWidth).toBe("1px");
  });

  test("Delete is an ordinary outlined button with red words, never a red block (Dev, 2026-12-24)", () => {
    mount(createElement(Button, { kind: "primary", tone: "danger", label: "Delete for good", onPress: () => {}, testID: "b" }));
    expect(["rgba(0, 0, 0, 0)", "transparent"]).toContain(css(byTestId("b")).backgroundColor);
    expect(css(byTestId("b")).borderTopWidth).toBe("1px");
    expect(css(document.querySelector("[data-testid='b'] [dir='auto']") as HTMLElement).color).toBe(rgb(lightPalette.crit));
  });
});

describe("Button, finished for the callers moved onto it (UI guide row 2)", () => {
  test("a button that opens a menu says so", () => {
    mount(createElement(Button, { kind: "quiet", label: "Choose group", hasPopup: "menu", onPress: () => {}, testID: "b" }));
    expect(byTestId("b").getAttribute("aria-haspopup")).toBe("menu");
  });

  test("a plain button carries no popup noise", () => {
    mount(createElement(Button, { kind: "quiet", label: "Copy link", onPress: () => {}, testID: "b" }));
    expect(byTestId("b").hasAttribute("aria-haspopup")).toBe(false);
  });

  test("the press reaches the caller with its event, so a menu can open where it was pressed", () => {
    let got: unknown = null;
    mount(createElement(Button, { kind: "quiet", label: "More", onPress: (event) => { got = event; }, testID: "b" }));
    act(() => byTestId("b").click());
    expect(got).not.toBeNull();
  });
});

describe("A filled hero takes the primary's fill (UI guide: never #8A9BF2 as a fill)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ThemeProvider } = require("../features/design/theme") as typeof import("../features/design/theme");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { darkColors } = require("../features/design/tokens/colors") as typeof import("../features/design/tokens/colors");

  test.each(["accent", "white", "decisionPrimary"] as const)("%s is cream on the dark board", (variant) => {
    mount(createElement(ThemeProvider, { scheme: "dark", children: createElement(Button, { variant, label: "Claim @maya", onPress: () => {}, testID: "b" }) }));
    const fill = css(byTestId("b")).backgroundColor;
    expect(fill).toBe(rgb(darkColors.white));
    expect(fill).not.toBe(rgb("#8A9BF2"));
  });

  test.each(["accent", "white", "decisionPrimary"] as const)("%s is Tex blue on paper", (variant) => {
    mount(createElement(ThemeProvider, { scheme: "light", children: createElement(Button, { variant, label: "Continue", onPress: () => {}, testID: "b" }) }));
    expect(css(byTestId("b")).backgroundColor).toBe(rgb(lightPalette.accent));
  });
});
