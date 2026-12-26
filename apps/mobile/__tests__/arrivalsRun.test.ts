/**
 * @jest-environment jsdom
 */

/**
 * AN ARRIVAL THAT IS WRITTEN HAS TO RUN (UI guide, section 6).
 *
 * Two arrivals were in the code and never on the screen, found by filming the
 * app frame by frame (Dec 24, 2026):
 *
 *  - The menu's keyframes were built per render, and react-native-web only
 *    makes a keyframes rule out of a `StyleSheet.create` style. In a browser
 *    the menu had `animation-duration: 1000ms` and `animation-name: none`.
 *  - The Undo line asked about reduced motion per toast. That hook starts at
 *    "reduced", so every toast was drawn whole on its first frame and the fade
 *    that followed went from 1 to 1.
 *
 * Both now read the answer the whole app shares, which is known before a menu
 * or a toast is ever shown.
 */

import { afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { AccessibilityInfo, Animated } from "react-native";
import { Dialog } from "../features/design/components/Dialog";
import { Menu } from "../features/design/components/Menu.web";
import { Reveal } from "../features/design/components/Reveal";
import { ToastHost } from "../features/design/components/Toast";
import { ThemeProvider } from "../features/design/theme";
import { motion } from "../features/design/tokens/motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
function mount(element: ReactElement): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(ThemeProvider, null, element)));
  roots.push(() => root.unmount());
  return container;
}
const byTestId = (id: string) => document.querySelector(`[data-testid='${id}']`) as HTMLElement | null;

/** Every rule react-native-web has written, as text. */
function sheetText(): string {
  return [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("\n");
}

// The app learns once whether the viewer allows motion. Here they do, and something on the page has already asked.
beforeAll(async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  const asked = mount(createElement(Reveal, { open: true }, null));
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
  asked.remove();
});

afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
});

describe("a menu", () => {
  test("arrives on keyframes the page really has, at the middle speed on the app's curve", () => {
    mount(
      createElement(Menu, {
        items: [{ id: "open", label: "Open" }],
        anchor: { x: 200, y: 40 },
        onPick: () => {},
        onClose: () => {},
      } as never),
    );
    const menu = byTestId("menu-root");
    expect(menu).not.toBeNull();
    // The class that names the animation, and its rule: a name with no keyframes behind it moves nothing.
    const named = [...menu!.classList].map((name) => sheetText().match(new RegExp(`\\.${name}\\s*\\{[^}]*animation-name:\\s*([^;}\\s]+)`))?.[1]).find(Boolean);
    expect(named).toBeDefined();
    expect(sheetText()).toContain(`@keyframes ${named}`);
    expect(sheetText()).toMatch(new RegExp(`animation-duration:\\s*${motion.layoutMs / 1000}s|animation-duration:\\s*${motion.layoutMs}ms`));
    // Nothing about the animation is left in the element's own style, where the keyframes would be dropped.
    expect(menu!.getAttribute("style") ?? "").not.toContain("animation");
  });
});

describe("a question", () => {
  test("dims the page and rises 8 on keyframes the page really has, at the middle speed", () => {
    mount(createElement(Dialog, { title: "Archive this note?", onClose: () => {}, children: null }));
    // The platform's modal has the dialog role too; the card is the one with the test id.
    const card = document.querySelector<HTMLElement>('[data-testid="dialog-sheet"], [data-testid="dialog-card"]')!;
    const sheet = sheetText();
    const keyframesOf = (node: HTMLElement) => {
      const named = [...node.classList].map((name) => sheet.match(new RegExp(`\\.${name}\\s*\\{[^}]*animation-name:\\s*([^;}\\s]+)`))?.[1]).find(Boolean);
      return named === undefined ? "" : (sheet.match(new RegExp(`@keyframes ${named}\\s*\\{[\\s\\S]*?\\}\\s*\\}`))?.[0] ?? "");
    };
    expect(keyframesOf(card)).toContain("translateY(8px) scale(.98)");
    expect(keyframesOf(card.parentElement!)).toMatch(/opacity:\s*0/);
  });
});

describe("the Undo line", () => {
  test("is drawn unseen and 8 lower, then asked to arrive at the middle speed", () => {
    // Under jest an animation jumps to its end as it starts, so the start is caught instead: what the line looked
    // like when it was asked to move, and what it was asked to do.
    const asked: { from: number; to: unknown; ms: unknown }[] = [];
    jest.spyOn(Animated, "timing").mockImplementation(((value: Animated.Value, config: { toValue: unknown; duration?: number }) => {
      asked.push({ from: (value as unknown as { __getValue(): number }).__getValue(), to: config.toValue, ms: config.duration });
      return { start() {}, stop() {}, reset() {} };
    }) as never);
    mount(createElement(ToastHost, { toasts: [{ id: "moved", message: "Moved note.md", undo: () => {} }], onDismiss: () => {} }));
    const toast = byTestId("toast-moved")!;
    expect(asked).toEqual([{ from: 0, to: 1, ms: motion.layoutMs }]);
    expect(toast.style.opacity).toBe("0");
    expect(toast.style.transform).toContain("translateY(8px)");
  });
});
