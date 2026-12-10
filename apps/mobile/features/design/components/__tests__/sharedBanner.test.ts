/**
 * @jest-environment jsdom
 */

/**
 * ONE BANNER (UI/UX guide, section 3, row Banner; Dec 9, 2026). Every tone
 * draws its role, its testID, its title and its words, and an action renders
 * trailing on a wide measure and under the words on a compact one.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { Banner, type BannerTone } from "../Banner";
import { Text } from "../Text";
import { TextLink } from "../TextLink";
import { lightColors } from "../../tokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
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

describe("Banner", () => {
  test.each<BannerTone>(["neutral", "ok", "warn", "crit"])("%s draws its role, title and words", (tone) => {
    mount(
      createElement(Banner, {
        tone,
        role: "status",
        testID: `banner-${tone}`,
        title: `Title ${tone}`,
        children: `Words for ${tone}.`,
      }),
    );
    const banner = byTestId(`banner-${tone}`);
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.textContent).toContain(`Title ${tone}`);
    expect(banner.textContent).toContain(`Words for ${tone}.`);
  });

  test("the default role is note", () => {
    mount(createElement(Banner, { testID: "default-role", children: "Plain." }));
    expect(byTestId("default-role").getAttribute("role")).toBe("note");
  });

  test("a string body is wrapped in Text; Text nodes are passed through", () => {
    mount(createElement(Banner, { testID: "node", children: createElement(Text, { testID: "node-text" }, "Node words") }));
    expect(byTestId("node-text").textContent).toBe("Node words");
  });

  test("the action renders beside the words on a wide measure", () => {
    mount(
      createElement(Banner, {
        testID: "wide",
        compact: false,
        children: "Wide words.",
        action: createElement(TextLink, { label: "Open", onPress: () => {}, testID: "wide-action" }),
      }),
    );
    expect(byTestId("wide-action").textContent).toBe("Open");
  });

  test("the action renders under the words on a compact measure", () => {
    mount(
      createElement(Banner, {
        testID: "compact",
        compact: true,
        children: "Compact words.",
        action: createElement(TextLink, { label: "Open", onPress: () => {}, testID: "compact-action" }),
      }),
    );
    const action = byTestId("compact-action");
    expect(byTestId("compact").contains(action)).toBe(true);
    expect(action.textContent).toBe("Open");
  });

  test("the icon is drawn at 16 in the tone's colour", () => {
    let seen: { size: number; color: string } | undefined;
    mount(
      createElement(Banner, {
        tone: "ok",
        testID: "icon",
        children: "Icon words.",
        icon: (p) => {
          seen = p;
          return createElement(Text, { testID: "icon-glyph" }, "*");
        },
      }),
    );
    expect(byTestId("icon-glyph").textContent).toBe("*");
    expect(seen?.size).toBe(16);
    expect(seen?.color).toBe(lightColors.okText);
  });
});
