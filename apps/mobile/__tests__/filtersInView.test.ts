/**
 * @jest-environment jsdom
 */

/**
 * Where a phone's one row of search filters rests, for somebody with several
 * workspaces (SUPA-343): part of a workspace shows before the row is moved, and
 * the workspace search is narrowed to is always in view.
 *
 * jsdom lays nothing out, so the sizes are given here: the arithmetic is asked
 * directly, and the row is mounted with a layout of its own to see it move.
 *
 * SABOTAGE: `settle` never scrolling fails "narrowing to a workspace brings it
 * into view"; the `byHand` check gone fails "a row moved by hand stays there".
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { FILTER_PEEK, restingOffset, useFilterInView } from "../features/console/layout/filtersInView";
import { SIDE_SCROLL_FADE } from "../features/design/components/SideScroll";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = { offset: 0, viewport: 390, content: 1000 };

describe("restingOffset: how far along the row rests", () => {
  test("a filter that shows already leaves the row at its start", () => {
    expect(restingOffset({ ...row, box: { left: 200, width: 120 }, whole: true })).toBe(0);
  });

  test("a workspace past the edge is brought in whole, clear of the fade", () => {
    const box = { left: 700, width: 100 };
    const x = restingOffset({ ...row, box, whole: true });
    expect(box.left + box.width - x).toBe(row.viewport - SIDE_SCROLL_FADE);
    expect(box.left - x).toBeGreaterThanOrEqual(SIDE_SCROLL_FADE);
  });

  test("All workspaces asks only for its first letters", () => {
    const x = restingOffset({ ...row, viewport: 320, box: { left: 330, width: 130 }, whole: false });
    expect(330 + FILTER_PEEK - x).toBe(320 - SIDE_SCROLL_FADE);
  });

  test("a workspace off the start of a moved row is brought back", () => {
    expect(restingOffset({ ...row, offset: 600, box: { left: 340, width: 100 }, whole: true })).toBe(340 - SIDE_SCROLL_FADE);
  });

  test("a name longer than the screen starts at its beginning", () => {
    expect(restingOffset({ ...row, box: { left: 400, width: 500 }, whole: true })).toBe(400 - SIDE_SCROLL_FADE);
  });

  test("never past the end, and nowhere while the row fits or is not measured", () => {
    expect(restingOffset({ ...row, box: { left: 950, width: 50 }, whole: true })).toBe(610);
    expect(restingOffset({ ...row, content: 380, box: { left: 300, width: 60 }, whole: true })).toBe(0);
    expect(restingOffset({ ...row, viewport: 0, box: { left: 300, width: 60 }, whole: true })).toBe(0);
  });
});

describe("the row itself", () => {
  type Hook = ReturnType<typeof useFilterInView>;
  let hook: Hook;
  const scrolls: number[] = [];
  let unmount = () => {};
  afterEach(() => {
    unmount();
    scrolls.length = 0;
  });

  const layout = (x: number, width: number) => ({ nativeEvent: { layout: { x, y: 0, width, height: 44 } } }) as never;
  const scrolled = (x: number) => act(() => hook.row.onScroll({ nativeEvent: { contentOffset: { x, y: 0 } } } as never));

  function mount() {
    const root = createRoot(document.createElement("div"));
    function Row(props: Parameters<typeof useFilterInView>[0]) {
      hook = useFilterInView(props);
      (hook.row.ref as { current: unknown }).current = { scrollTo: jest.fn(({ x }: { x: number }) => void scrolls.push(x)) };
      return null;
    }
    const show = (target: string, query = "") => act(() => root.render(createElement(Row, { target, whole: target !== "all", query })));
    show("all");
    act(() => {
      hook.row.onLayout(layout(0, 390));
      hook.row.onContentSizeChange(1000);
      hook.onGroupLayout(layout(200, 700));
      hook.onFilterLayout("all")(layout(10, 130));
      hook.onFilterLayout("lumio")(layout(500, 90));
    });
    unmount = () => act(() => root.unmount());
    return show;
  }

  test("at rest it stays at its start when All workspaces shows", () => {
    mount();
    expect(scrolls).toEqual([]);
  });

  test("narrowing to a workspace brings it into view", () => {
    const show = mount();
    show("lumio");
    expect(scrolls).toEqual([200 + 500 + 90 + SIDE_SCROLL_FADE - 390]);
  });

  test("a row moved by hand stays there, until the words change", () => {
    const show = mount();
    show("lumio");
    scrolled(scrolls[0]!);
    scrolled(0);
    act(() => hook.onFilterLayout("lumio")(layout(504, 90)));
    expect(scrolls).toHaveLength(1);
    show("lumio", "road");
    expect(scrolls).toHaveLength(2);
  });
});
