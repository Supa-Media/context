/**
 * @jest-environment jsdom
 */

/**
 * Where a phone's one row of search filters rests, for somebody with several
 * workspaces (SUPA-343): it stays at its start until a workspace is picked, and
 * the picked workspace is always in view.
 *
 * jsdom lays nothing out, so the second half gives the real row a browser's
 * layout: places come from `offsetLeft`, always as they are now, and `onLayout`
 * comes from a ResizeObserver, which speaks when a size changes and never when
 * only a place does. That silence was the bug: typing puts "All 13" in front of
 * the workspaces, and a place remembered from before it left the row short.
 *
 * SABOTAGE (each run once, each failed the test named):
 *  - the row and its hook as they were at f9e59328, which remembered places:
 *    "typing, then picking a workspace" and "typing leaves the row at its start".
 *  - `settle` never scrolling: "picking a workspace brings it into view".
 *  - `byHand` never set: "a row moved by hand stays there, until the words change".
 *  - the `resized` check gone, or the `moved` one: "a row pulled back as it got shorter".
 *  - `ROOM_FOR_ICONS` at 0: "under 375 wide the counted kinds go without icons".
 */

import { afterAll, afterEach, beforeAll, describe, expect, test } from "@jest/globals";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { restingOffset } from "../features/console/layout/filtersInView";
import { lookInFor } from "../features/console/layout/SearchLookIn";
import { SIDE_SCROLL_FADE } from "../features/design/components/SideScroll";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = { offset: 0, viewport: 390, content: 1000 };

describe("restingOffset: how far along the row rests", () => {
  test("a filter that shows already leaves the row at its start", () => {
    expect(restingOffset({ ...row, box: { left: 200, width: 120 } })).toBe(0);
  });

  test("a workspace past the edge is brought in whole, clear of the fade", () => {
    const box = { left: 700, width: 100 };
    const x = restingOffset({ ...row, box });
    expect(box.left + box.width - x).toBe(row.viewport - SIDE_SCROLL_FADE);
    expect(box.left - x).toBeGreaterThanOrEqual(SIDE_SCROLL_FADE);
  });

  test("a workspace off the start of a moved row is brought back", () => {
    expect(restingOffset({ ...row, offset: 600, box: { left: 340, width: 100 } })).toBe(340 - SIDE_SCROLL_FADE);
  });

  test("a name longer than the screen starts at its beginning", () => {
    expect(restingOffset({ ...row, box: { left: 400, width: 500 } })).toBe(400 - SIDE_SCROLL_FADE);
  });

  test("never past the end, and nowhere while the row fits or is not measured", () => {
    expect(restingOffset({ ...row, box: { left: 950, width: 50 } })).toBe(610);
    expect(restingOffset({ ...row, content: 380, box: { left: 300, width: 60 } })).toBe(0);
    expect(restingOffset({ ...row, viewport: 0, box: { left: 300, width: 60 } })).toBe(0);
  });
});

describe("the row itself, laid out as a browser does", () => {
  const PAD = 16;
  const GAP = 4;
  let viewport = 390;

  const id = (node: Element | null) => node?.getAttribute("data-testid") ?? "";
  const isContent = (node: Element) => id(node.parentElement) === "search-filters";
  const isLine = (node: Element) => node.hasAttribute("aria-hidden") && node.childElementCount === 0 && node.textContent === "";
  function widthOf(node: Element): number {
    if (id(node) === "search-filters") return viewport;
    if (isContent(node) || id(node) === "workspaces") {
      const each = [...node.children].map(widthOf);
      return each.reduce((sum, width) => sum + width, 0) + GAP * (each.length - 1) + (isContent(node) ? 2 * PAD : 0);
    }
    if (isLine(node)) return 9;
    // A name's letters, a drawn icon, and the room either side.
    return (node.textContent ?? "").length * 8 + (node.querySelector("svg") ? 21 : 0) + 16;
  }
  function leftOf(node: Element): number {
    const parent = node.parentElement;
    if (!parent || !(isContent(parent) || isContent(node) || id(parent) === "workspaces" || id(parent) === "search-filters")) return 0;
    if (id(parent) === "search-filters") return 0;
    let x = isContent(parent) ? PAD : 0;
    for (const before of parent.children) {
      if (before === node) return x;
      x += widthOf(before) + GAP;
    }
    return x;
  }

  const seen = new Map<Element, number>();
  let told: (entries: { target: Element }[]) => void = () => {};
  /** A frame: whatever changed size is told so, then the measurements it asked for are answered. */
  async function frame() {
    for (let turn = 0; turn < 3; turn += 1) {
      const changed = [...seen].filter(([node, width]) => node.isConnected && widthOf(node) !== width).map(([target]) => ({ target }));
      for (const { target } of changed) seen.set(target, widthOf(target));
      await act(async () => {
        if (changed.length > 0) told(changed);
        await new Promise((done) => setTimeout(done, 5));
      });
    }
  }

  /** `react-native-web` tells a scroll at once only after 100 ms of none, and tells the last place again then. */
  const still = () => act(async () => void (await new Promise((done) => setTimeout(done, 130))));

  const real = new Map<string, PropertyDescriptor | undefined>();
  const fake = (name: string, descriptor: PropertyDescriptor) => {
    real.set(name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name));
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, ...descriptor });
  };
  function moveTo(node: Element, x: number) {
    if (node.scrollLeft === x) return;
    node.scrollLeft = x;
    node.dispatchEvent(new Event("scroll"));
  }
  beforeAll(() => {
    (window as { ResizeObserver?: unknown }).ResizeObserver = class {
      constructor(tell: typeof told) {
        told = tell;
      }
      observe(node: Element) {
        if (!seen.has(node)) seen.set(node, -1);
      }
      unobserve(node: Element) {
        seen.delete(node);
      }
      disconnect() {}
    };
    fake("offsetWidth", { get(this: Element) { return widthOf(this); } });
    fake("offsetLeft", { get(this: Element) { return leftOf(this); } });
    fake("offsetParent", { get(this: Element) { return this.parentElement; } });
    fake("scrollWidth", { get(this: Element) { return this.firstElementChild ? widthOf(this.firstElementChild) : 0; } });
    fake("scroll", { value(this: Element, { left }: { left: number }) { moveTo(this, Math.max(0, Math.min(left, this.scrollWidth - viewport))); } });
  });
  afterAll(() => {
    delete (window as { ResizeObserver?: unknown }).ResizeObserver;
    for (const [name, was] of real) {
      if (was) Object.defineProperty(HTMLElement.prototype, name, was);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
    }
  });

  let unmount = () => {};
  afterEach(() => unmount());

  /** The row as search draws it, for somebody with four workspaces. */
  async function search(width: number) {
    viewport = width;
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 844 });
    act(() => void window.dispatchEvent(new Event("resize")));
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    unmount = () => {
      act(() => root.unmount());
      host.remove();
      seen.clear();
    };
    const show = async ({ query = "", found = 0, on = "all" }: { query?: string; found?: number; on?: string }) => {
      const lookIn = lookInFor({
        notes: [{ path: "work/plan.md", tags: [] }],
        folders: ["work"],
        scope: null,
        rootLabel: "Northwind",
        onOpenFolder: () => {},
        onOpenTag: () => {},
        scopes: {
          first: false,
          testID: "workspaces",
          choices: ["all", "common-ground", "gamma", "lumio", "harbor"].map((key) => ({
            key,
            label: key === "all" ? "All workspaces" : `@${key}`,
            on: key === on,
            onPress: () => {},
            testID: `scope-${key}`,
          })),
        },
      });
      const drawn = lookIn.render({ query, found, look: "all", setLook: () => {} } as never) as { chips: ReactNode };
      act(() => {
        root.render(drawn.chips);
      });
      // A row that got shorter than where it rests is pulled back, before anything says its new size.
      const node = scroller();
      act(() => moveTo(node, Math.min(node.scrollLeft, Math.max(0, node.scrollWidth - width))));
      await frame();
    };
    const scroller = () => host.querySelector('[data-testid="search-filters"]')!;
    /** Where a filter shows on the screen, from its start to its end. */
    const shown = (testID: string) => {
      const node = host.querySelector(`[data-testid="${testID}"]`)!;
      const group = id(node.parentElement) === "workspaces" ? leftOf(node.parentElement!) : 0;
      const start = group + leftOf(node) - scroller().scrollLeft;
      return { start, end: start + widthOf(node) };
    };
    const inView = (testID: string) => {
      const { start, end } = shown(testID);
      return start >= SIDE_SCROLL_FADE - 1 && end <= width - SIDE_SCROLL_FADE + 1;
    };
    /** Moves the row as a thumb or the browser does, and waits until the web's row says it is still. */
    const move = async (x: number) => {
      act(() => moveTo(scroller(), x));
      await still();
    };
    await show({});
    return { show, shown, inView, at: () => scroller().scrollLeft, move, icons: () => host.querySelectorAll("svg").length };
  }

  test.each([320, 360, 375, 390, 430])("picking a workspace brings it into view at %i wide", async (width) => {
    const app = await search(width);
    expect(app.inView("scope-lumio")).toBe(false);
    await app.show({ on: "lumio" });
    expect(app.inView("scope-lumio")).toBe(true);
  });

  test.each([320, 360, 375, 390, 430])("typing, then picking a workspace, brings it into view at %i wide", async (width) => {
    const app = await search(width);
    await app.show({ query: "work", found: 12 });
    await app.show({ query: "work", found: 12, on: "lumio" });
    expect(app.inView("scope-lumio")).toBe(true);
  });

  test("a workspace picked before typing is still in view after it, and when the counts arrive", async () => {
    const app = await search(390);
    await app.show({ on: "lumio" });
    await app.show({ query: "work", on: "lumio" });
    expect(app.inView("scope-lumio")).toBe(true);
    await app.show({ query: "work", found: 1200, on: "lumio" });
    expect(app.inView("scope-lumio")).toBe(true);
  });

  test.each([320, 360, 375, 390, 430])("typing leaves the row at its start, with All and a workspace showing at %i wide", async (width) => {
    const app = await search(width);
    await app.show({ query: "work", found: 12 });
    expect(app.at()).toBe(0);
    expect(app.shown("look-in-all").start).toBe(PAD);
    expect(app.shown("scope-all").start).toBeLessThan(width);
  });

  test("under 375 wide the counted kinds go without icons, and no other row does", async () => {
    const narrow = await search(360);
    expect(narrow.icons()).toBe(3);
    await narrow.show({ query: "work", found: 12 });
    expect(narrow.icons()).toBe(0);
    unmount();
    const phone = await search(375);
    await phone.show({ query: "work", found: 12 });
    expect(phone.icons()).toBe(3);
  });

  test("a row moved by hand stays there, until the words change", async () => {
    const app = await search(390);
    await app.show({ query: "work", found: 1, on: "lumio" });
    await still();
    await app.move(0);
    await app.show({ query: "work", found: 1200, on: "lumio" });
    expect(app.at()).toBe(0);
    await app.show({ query: "works", found: 1200, on: "lumio" });
    expect(app.inView("scope-lumio")).toBe(true);
  });

  test("a row pulled back as it got shorter was not moved by hand", async () => {
    const app = await search(390);
    await app.show({ query: "work", found: 120000, on: "harbor" });
    await still();
    const before = app.at();
    await app.show({ query: "work", found: 1, on: "harbor" });
    await still();
    expect(app.at()).toBeLessThan(before);
    // So it is still kept in view when more is found.
    await app.show({ query: "work", found: 120000, on: "harbor" });
    expect(app.inView("scope-harbor")).toBe(true);
  });
});
