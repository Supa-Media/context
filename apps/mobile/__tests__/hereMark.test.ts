/**
 * @jest-environment jsdom
 */

/**
 * The "where you are" highlighter wraps its child and carries its test id.
 *
 * jsdom performs no layout, so the swipe itself (drawn once the wrapper
 * measures a size) is not asserted here; the tree test covers where it sits.
 */

import { describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { claimSwipe, HereMark } from "../features/design/components/HereMark";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("HereMark", () => {
  test("renders its child text and carries the test id", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
    act(() =>
      root.render(
        createElement(HereMark, { seed: "plan.md", testID: "here" } as never, createElement("span", null, "plan")),
      ),
    );
    const wrap = container.querySelector("[data-testid='here']");
    expect(wrap).not.toBeNull();
    expect(wrap?.textContent).toBe("plan");
    act(() => root.unmount());
    container.remove();
  });
});

describe("when the where-you-are mark swipes on", () => {
  test("every new seed swipes on; the first of a group, there as the page opened, does not, nor the same seed redrawn", () => {
    expect(claimSwipe("test-group", "a.md")).toBe(false);
    expect(claimSwipe("test-group", "a.md")).toBe(false);
    expect(claimSwipe("test-group", "b.md")).toBe(true);
    expect(claimSwipe("test-group", "a.md")).toBe(true);
  });

  test("groups are apart: the account menu's mark does not reset the tree's", () => {
    expect(claimSwipe("test-tree", "a.md")).toBe(false);
    expect(claimSwipe("test-account", "b.md")).toBe(false);
    expect(claimSwipe("test-tree", "a.md")).toBe(false);
    expect(claimSwipe("test-tree", "b.md")).toBe(true);
  });
});
