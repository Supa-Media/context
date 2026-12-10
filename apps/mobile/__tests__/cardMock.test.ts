/**
 * @jest-environment jsdom
 */

/**
 * The shared Card is drawn to Sayo's approved mock ("Context pages, drawn to
 * the guide", Dec 9, 2026): a hairline edge in `lineStrong`, corner 10 on
 * every width, the page's paper (`surface`) inside, padding 12 x 14, no
 * shadow. Not the old tinted `surface2` box with a 16 corner on a phone.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { Card } from "../features/design/components/Card";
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


const CARD = "shared-card";
const card = () => byTestId(CARD);

describe("Card, drawn to the mock", () => {
  const cases: [string, Colors][] = [
    ["light", lightColors],
    ["dark", darkColors],
  ];

  test.each(cases)("%s: a lineStrong hairline on the page's paper, no tint, no shadow", (scheme, colors) => {
    mount(createElement(ThemeProvider, { scheme: scheme as "light" | "dark", children: createElement(Card, { testID: CARD, children: null }) }));
    const style = getComputedStyle(card());
    expect(style.borderTopWidth).toBe("1px");
    expect(rgba(style.borderTopColor)).toBe(rgba(colors.lineStrong));
    expect(rgba(style.backgroundColor)).toBe(rgba(colors.surface));
    expect(style.boxShadow === "" || style.boxShadow === "none").toBe(true);
  });

  test.each([1440, 390])("at %ipx: corner 10, padding 12 x 14", (width) => {
    mount(createElement(ThemeProvider, { scheme: "light", children: createElement(Card, { testID: CARD, children: null }) }));
    widthIs(width);
    const style = getComputedStyle(card());
    expect(style.borderTopLeftRadius).toBe(px(radii.card));
    expect(radii.card).toBe(10);
    expect(style.paddingTop).toBe(px(12));
    expect(style.paddingLeft).toBe(px(14));
  });
});
