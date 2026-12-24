/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * Someone's picture falls back to a brush drawing, never a letter (UI guide,
 * 3-components, "Someone's picture"; Dev2, 2026-09-28). A sheet's person
 * cell used to draw the name's first letter in a tinted square; it now draws
 * the same face as every other surface (`PersonFace`).
 *
 * Sabotage record (temporary local edit, reverted): the letter square put
 * back in `CellDisplay`'s person branch turns both checks red.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { CellDisplay } =
  require("../features/console/files/sheet/CellDisplay") as typeof import("../features/console/files/sheet/CellDisplay");

const live: Array<() => void> = [];
afterEach(() => {
  while (live.length > 0) live.pop()!();
});

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(element));
  live.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

describe("a sheet's person cell", () => {
  test("draws a brush drawing, not the first letter", () => {
    const host = mount(createElement(CellDisplay, { type: "person", text: "Ada Lovelace", optionIndex: 0 }));
    expect(host.querySelector('[data-testid="person-face-drawn"]')).not.toBeNull();
    const words = Array.from(host.querySelectorAll("div"))
      .filter((node) => node.children.length === 0)
      .map((node) => node.textContent);
    expect(words).not.toContain("A");
    expect(host.textContent).toContain("Ada Lovelace");
  });
});

describe("a bot with no logo", () => {
  const bot = { name: "Hermes", src: null } as unknown as import("../features/console/faces/botIdentity").BotIdentity;

  test("draws a brush drawing on a tile, not its first letter", () => {
    const { BotAvatar } =
      require("../features/console/faces/BotAvatar") as typeof import("../features/console/faces/BotAvatar");
    const host = mount(createElement(BotAvatar, { bot, size: 20 }));
    expect(host.querySelector('[data-testid="bot-avatar-drawn"]')).not.toBeNull();
    expect(host.textContent).toBe("");
  });

  test("in the editor's DOM, too", () => {
    const { botNode } = require("../features/console/faces/faceDom") as typeof import("../features/console/faces/faceDom");
    const node = botNode(bot, "cm-cmt-av");
    expect(node.querySelector("img")).not.toBeNull();
    expect(node.textContent).toBe("");
  });
});
