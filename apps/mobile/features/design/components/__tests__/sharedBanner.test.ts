/**
 * @jest-environment jsdom
 */

/**
 * ONE BANNER (UI/UX guide, section 3, row Banner; Dec 9, 2026). The box is a
 * plain hairline on the page's own ground: no tinted wash, ever. A status
 * draws its words with a pencil mark; the title can carry a testID; an action
 * renders trailing on a wide measure and under the words on a compact one.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { Banner } from "../Banner";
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

const WASH_COLOURS = Object.entries(lightColors)
  .filter(([name]) => /Wash/.test(name))
  .map(([, value]) => value);

describe("Banner", () => {
  test("the box is a 1px hairline with no wash background", () => {
    mount(createElement(Banner, { testID: "plain", children: "Plain words." }));
    const style = getComputedStyle(byTestId("plain"));
    expect(style.borderTopWidth).toBe("1px");
    expect(style.borderBottomWidth).toBe("1px");
    expect(style.borderLeftWidth).toBe("1px");
    expect(style.borderRightWidth).toBe("1px");
    expect(["", "transparent", "rgba(0, 0, 0, 0)"]).toContain(style.backgroundColor);
    expect(WASH_COLOURS).not.toContain(style.backgroundColor);
  });

  test.each<"ok" | "waiting" | "blocked" | "done">(["ok", "waiting", "blocked", "done"])(
    "status %s keeps the box plain and draws its words",
    (status) => {
      mount(
        createElement(Banner, {
          status,
          role: "status",
          testID: `status-${status}`,
          title: `Title for ${status}`,
          children: `Words for ${status}.`,
        }),
      );
      const banner = byTestId(`status-${status}`);
      const style = getComputedStyle(banner);
      expect(style.borderTopWidth).toBe("1px");
      expect(WASH_COLOURS).not.toContain(style.backgroundColor);
      expect(banner.getAttribute("role")).toBe("status");
      expect(banner.textContent).toContain(`Title for ${status}`);
      expect(banner.textContent).toContain(`Words for ${status}.`);
    },
  );

  test("the default role is note", () => {
    mount(createElement(Banner, { testID: "default-role", children: "Plain." }));
    expect(byTestId("default-role").getAttribute("role")).toBe("note");
  });

  test("a status title renders its words", () => {
    mount(createElement(Banner, { testID: "status-words", status: "ok", title: "Saved to your notes" }));
    expect(byTestId("status-words").textContent).toContain("Saved to your notes");
  });

  test("titleTestID lands on a plain title", () => {
    mount(createElement(Banner, { testID: "plain-title", title: "Plain title", titleTestID: "plain-title-words" }));
    const title = byTestId("plain-title-words");
    expect(title.textContent).toBe("Plain title");
    expect(byTestId("plain-title").contains(title)).toBe(true);
  });

  test("titleTestID lands on a status title", () => {
    mount(createElement(Banner, { testID: "status-title", status: "blocked", title: "Couldn't send", titleTestID: "blocked-words" }));
    const title = byTestId("blocked-words");
    expect(title.textContent).toContain("Couldn't send");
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
    const action = byTestId("wide-action");
    expect(byTestId("wide").contains(action)).toBe(true);
    expect(action.textContent).toBe("Open");
  });

  test("the action renders under the words on a compact measure", () => {
    mount(
      createElement(Banner, {
        testID: "compact",
        compact: true,
        title: "Compact title",
        children: "Compact words.",
        action: createElement(TextLink, { label: "Open", onPress: () => {}, testID: "compact-action" }),
      }),
    );
    const action = byTestId("compact-action");
    expect(byTestId("compact").contains(action)).toBe(true);
    expect(action.textContent).toBe("Open");
    // The action follows the words in document order, so it sits under them.
    const words = byTestId("compact").textContent ?? "";
    expect(words.indexOf("Compact words.")).toBeLessThan(words.indexOf("Open"));
  });

  test("the icon is drawn at 16 in the accent blue, as every icon is", () => {
    let seen: { size: number; color: string } | undefined;
    mount(
      createElement(Banner, {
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
    expect(seen?.color).toBe(lightColors.accent);
  });
});
