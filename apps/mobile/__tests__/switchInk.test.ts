/**
 * @jest-environment jsdom
 */

/**
 * The on/off switch (`design/components/Switch.tsx`): a 36 × 22 track with a
 * 16px knob and a 3px inset. Off is a quiet outline with a knob in the same color; on is
 * Context blue with a paper knob, and never a status colour.
 *
 * Owner, 2026-12-22, replacing the ink switch of 2026-12-08: "why are these
 * black instead of our context blue".
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { Switch, SWITCH_HIT, SWITCH_HEIGHT, SWITCH_KNOB, SWITCH_WIDTH } from "../features/design/components/Switch";
import { ThemeProvider } from "../features/design/theme";
import { darkColors, lightColors, type Colors } from "../features/design/tokens/colors";
import { radii } from "../features/design/tokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function widthIs(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

const roots: (() => void)[] = [];
afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
});

function mount(element: ReactElement): HTMLElement {
  widthIs(1440);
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
const px = (n: number) => `${n}px`;

/** Colours as `r,g,b[,a]` so a hex token and jsdom's `rgb(...)` compare equal. */
function rgba(value: string): string {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},1`;
  }
  const parts = value.match(/[\d.]+/g);
  if (!parts) throw new Error(`not a colour: ${value}`);
  return (parts.length === 3 ? [...parts, "1"] : parts).map(Number).join(",");
}

const SWITCH_TESTID = "ink-switch";
const track = () => byTestId(`${SWITCH_TESTID}-track`);
const knob = () => track().firstElementChild as HTMLElement;

describe("Switch geometry", () => {
  test("the track is 36 × 22, fully rounded, and the press target is 44", () => {
    mount(createElement(ThemeProvider, { scheme: "light", children: createElement(Switch, { value: false, onValueChange: () => {}, label: "Plugin", testID: SWITCH_TESTID }) }));
    expect([SWITCH_WIDTH, SWITCH_HEIGHT, SWITCH_HIT]).toEqual([36, 22, 44]);
    const style = getComputedStyle(track());
    expect(style.width).toBe(px(36));
    expect(style.height).toBe(px(22));
    expect(style.borderTopLeftRadius).toBe(px(radii.pill));
  });

  test("the knob is 16px inside a 1.5px outline", () => {
    mount(createElement(ThemeProvider, { scheme: "light", children: createElement(Switch, { value: false, onValueChange: () => {}, label: "Plugin", testID: SWITCH_TESTID }) }));
    expect(SWITCH_KNOB).toBe(16);
    expect(getComputedStyle(knob()).width).toBe(px(16));
    expect(getComputedStyle(knob()).height).toBe(px(16));
    expect(getComputedStyle(track()).borderTopWidth).toBe("1.5px");
    expect(getComputedStyle(track()).paddingTop).toBe("1.5px");
  });
});

describe("Switch colours", () => {
  const cases: [string, Colors][] = [
    ["light", lightColors],
    ["dark", darkColors],
  ];

  test.each(cases)("%s off: a quiet outline with a knob in the same color and no fill", (scheme, colors) => {
    mount(createElement(ThemeProvider, { scheme: scheme as "light" | "dark", children: createElement(Switch, { value: false, onValueChange: () => {}, label: "Plugin", testID: SWITCH_TESTID }) }));
    const style = getComputedStyle(track());
    expect(rgba(style.borderTopColor)).toBe(rgba(colors.controlLine));
    // No fill: the on colour at nothing, so the track fills through it as the knob crosses.
    expect(rgba(style.backgroundColor).split(",").pop()).toBe("0");
    expect(rgba(getComputedStyle(knob()).backgroundColor)).toBe(rgba(colors.controlLine));
  });

  test.each(cases)("%s on: a Context blue track with a paper knob", (scheme, colors) => {
    mount(createElement(ThemeProvider, { scheme: scheme as "light" | "dark", children: createElement(Switch, { value: true, onValueChange: () => {}, label: "Plugin", testID: SWITCH_TESTID }) }));
    const style = getComputedStyle(track());
    expect(rgba(style.backgroundColor)).toBe(rgba(colors.switchOn));
    expect(rgba(style.borderTopColor)).toBe(rgba(colors.switchOn));
    expect(rgba(getComputedStyle(knob()).backgroundColor)).toBe(rgba(colors.switchKnob));
  });

  test("on is blue, never ink and never a status colour", () => {
    mount(createElement(ThemeProvider, { scheme: "light", children: createElement(Switch, { value: true, onValueChange: () => {}, label: "Plugin", testID: SWITCH_TESTID }) }));
    const fill = rgba(getComputedStyle(track()).backgroundColor);
    for (const other of [lightColors.text, lightColors.ok, lightColors.statusWarn]) expect(fill).not.toBe(rgba(other));
  });
});
