/**
 * @jest-environment jsdom
 */

/**
 * The Studio transport's progress is drawn in ink, as the approved mock draws
 * progress (Dec 9 rebuild): never a blue accent fill, which the Mock Verifier
 * fails on sight.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "../features/design/theme";
import { darkColors, lightColors, type Colors } from "../features/design/tokens/colors";
import { StudioTransport } from "../features/studio/StudioTransport";
import type { StudioPlayer } from "../features/studio/useStudioPlayer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
});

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

const player = {
  status: "paused",
  time: 3,
  current: 1,
  loop: false,
  toggle: () => {},
  restart: () => {},
  jump: () => {},
  setLoop: () => {},
} as unknown as StudioPlayer;

describe("Studio transport progress", () => {
  const cases: [string, Colors][] = [
    ["light", lightColors],
    ["dark", darkColors],
  ];
  test.each(cases)("%s: the played part is ink, not the accent", (scheme, colors) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() =>
      root.render(
        createElement(ThemeProvider, {
          scheme: scheme as "light" | "dark",
          children: createElement(StudioTransport, { player, rows: [], total: 10 }),
        }),
      ),
    );
    roots.push(() => root.unmount());
    const fill = document.querySelector("[data-testid='studio-progress']") as HTMLElement;
    const bg = rgba(getComputedStyle(fill).backgroundColor);
    expect(bg).toBe(rgba(colors.text));
    expect(bg).not.toBe(rgba(colors.accent));
  });
});
