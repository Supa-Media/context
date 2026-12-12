/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * The shared sideways scroller.
 *
 * The rules are pure: which edges have more beyond them (`sideScrollEdges`) and
 * the mask that fades them (`sideScrollFade`). Those are asserted directly over
 * their cases, because an off-by-one at an edge is exactly the kind of thing a
 * screenshot misses.
 *
 * The drawing is mounted for real, because the things that can be wrong about it
 * are facts about the DOM react-native-web produces: that the row is there, and
 * that its content container carries the trailing room. jsdom performs no layout,
 * so the fade itself is checked as the mask string, not as pixels.
 */

const { SideScroll, sideScrollEdges, sideScrollFade, SIDE_SCROLL_FADE, SIDE_SCROLL_ROOM } =
  require("../features/design/components/SideScroll") as typeof import("../features/design/components/SideScroll");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const live: Array<() => void> = [];
afterEach(() => {
  while (live.length > 0) live.pop()?.();
  document.body.innerHTML = "";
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

describe("sideScrollEdges: which edges have more beyond them", () => {
  test("unmeasured, both edges are off", () => {
    expect(sideScrollEdges(0, 0, 0)).toEqual({ before: false, after: false });
  });

  test("at the start of overflowing content, only the trailing edge has more", () => {
    expect(sideScrollEdges(0, 300, 600)).toEqual({ before: false, after: true });
  });

  test("in the middle of overflowing content, both edges have more", () => {
    expect(sideScrollEdges(150, 300, 600)).toEqual({ before: true, after: true });
  });

  test("at the end, only the leading edge has more", () => {
    expect(sideScrollEdges(300, 300, 600)).toEqual({ before: true, after: false });
  });

  test("content that fits has neither edge", () => {
    expect(sideScrollEdges(0, 300, 200)).toEqual({ before: false, after: false });
  });

  test("one point of rounding slack does not make a row look scrollable", () => {
    expect(sideScrollEdges(0, 300, 301)).toEqual({ before: false, after: false });
    expect(sideScrollEdges(1, 300, 600)).toEqual({ before: false, after: true });
  });
});

describe("sideScrollFade: the mask that says there is more", () => {
  test("returns null when neither edge has more beyond it", () => {
    expect(sideScrollFade({ before: false, after: false })).toBeNull();
  });

  test("with more on the trailing side, the right of the mask falls to transparent", () => {
    const style = sideScrollFade({ before: false, after: true }) as unknown as Record<string, string> | null;
    // Under jest this is react-native-web, so the mask is the web one.
    expect(style).not.toBeNull();
    const mask = style?.maskImage ?? "";
    expect(mask).toContain("transparent");
    expect(mask).toContain(`black calc(100% - ${SIDE_SCROLL_FADE}px), transparent`);
    expect(mask.indexOf("transparent")).toBeGreaterThan(mask.indexOf(`calc(100% - ${SIDE_SCROLL_FADE}px)`));
    expect(style?.WebkitMaskImage).toBe(mask);
  });

  test("with more on the leading side, the left of the mask falls from transparent", () => {
    const mask = (sideScrollFade({ before: true, after: false }) as unknown as Record<string, string>).maskImage;
    expect(mask).toContain(`transparent, black ${SIDE_SCROLL_FADE}px`);
  });
});

describe("SideScroll: mounted", () => {
  test("renders its row and its children", () => {
    const host = mount(
      createElement(
        SideScroll,
        { testID: "side-row" },
        createElement("div", { key: "a", "data-testid": "side-a" }, "one"),
        createElement("div", { key: "b", "data-testid": "side-b" }, "two"),
      ),
    );
    const row = host.querySelector('[data-testid="side-row"]');
    expect(row).not.toBeNull();
    expect(host.querySelector('[data-testid="side-a"]')?.textContent).toBe("one");
    expect(host.querySelector('[data-testid="side-b"]')?.textContent).toBe("two");
  });

  test("the content container carries the default room after the last item", () => {
    const host = mount(
      createElement(
        SideScroll,
        { testID: "side-room" },
        createElement("div", { key: "a" }, "one"),
      ),
    );
    const row = host.querySelector('[data-testid="side-room"]') as HTMLElement;
    const container = row.firstElementChild as HTMLElement;
    expect(SIDE_SCROLL_ROOM).toBe(24);
    expect(getComputedStyle(container).paddingRight).toBe(`${SIDE_SCROLL_ROOM}px`);
  });
});
