/**
 * @jest-environment jsdom
 */

/**
 * ONE BUTTON, ONE STAMP (the owner's pick R8, Dec 8, 2026).
 *
 * Buttons are "an inked stamp shape with slightly uneven edges": a rounded
 * rectangle whose edges wobble by at most half a point, one drawing per label,
 * solid for primary and danger and a hollow ink outline for every other kind.
 * These hold the stamp's geometry and the primary fill; the icon button and
 * the hero buttons are not stamped.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../features/design/components/Button";
import { ThemeProvider } from "../features/design/theme";
import { seedOf, sketchStrokes } from "../features/design/components/sketch/sketchGeometry";
import { darkColors, lightColors } from "../features/design/tokens/colors";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
  jest.restoreAllMocks();
});

/** The palette follows the window's width, so a test that is not about a phone makes it wide. */
function widthIs(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

function mount(element: ReactElement): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  roots.push(() => root.unmount());
  return container;
}

/**
 * jsdom lays nothing out, so a button reports no size to `onLayout`. Give
 * every element the box a button would have, and report each observed node to
 * the layout observer as a browser does once it has laid it out.
 */
function laidOut(width: number, height: number) {
  jest.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);
  jest.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(height);
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    constructor(private readonly callback: (entries: { target: Element }[]) => void) {}
    observe(target: Element) {
      this.callback([{ target }]);
    }
    unobserve() {}
    disconnect() {}
  };
}

/** The signed distance from a point to a rounded rectangle's outline (0 on the edge). */
function distanceToRoundedRect(px: number, py: number, w: number, h: number, corner: number): number {
  const r = Math.min(corner, w / 2, h / 2);
  const qx = Math.abs(px - w / 2) - (w / 2 - r);
  const qy = Math.abs(py - h / 2) - (h / 2 - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return Math.abs(outside + Math.min(Math.max(qx, qy), 0) - r);
}

/** `onLayout` is measured on a timer, so let it fire inside the act. */
async function settle(): Promise<void> {
  await act(() => new Promise<void>((done) => setTimeout(done, 0)));
}

function pointsOf(d: string): [number, number][] {
  const numbers = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  return numbers.reduce<[number, number][]>((acc, n, i) => {
    if (i % 2 === 0) acc.push([n, 0]);
    else acc[acc.length - 1]![1] = n;
    return acc;
  }, []);
}

describe("sketchStrokes('stamp')", () => {
  test("one label draws one stamp: the same seed gives the same path", () => {
    const first = sketchStrokes("stamp", 120, 36, seedOf("Save"), undefined, 6);
    expect(sketchStrokes("stamp", 120, 36, seedOf("Save"), undefined, 6)).toEqual(first);
    expect(sketchStrokes("stamp", 120, 36, seedOf("Save"), undefined, 6)[0]!.d).toBe(first[0]!.d);
    expect(sketchStrokes("stamp", 120, 36, seedOf("Cancel"), undefined, 6)[0]!.d).not.toBe(first[0]!.d);
  });

  test.each<[number, number, number]>([
    [120, 36, 6],
    [96, 28, 6],
    [140, 44, 10],
  ])("a %ix%i stamp with a %i corner stays within 0.6pt of its rounded rectangle", (w, h, corner) => {
    for (const label of ["Save", "Cancel", "Delete draft", "Ünïcode"]) {
      const [stroke] = sketchStrokes("stamp", w, h, seedOf(label), undefined, corner);
      expect(stroke!.pen).toBe("stamp");
      expect(stroke!.d.endsWith("Z")).toBe(true);
      for (const [x, y] of pointsOf(stroke!.d)) {
        expect(distanceToRoundedRect(x, y, w, h, corner)).toBeLessThanOrEqual(0.6);
      }
    }
  });

  test("the edges are uneven: the outline is not the ruled rectangle", () => {
    const [stroke] = sketchStrokes("stamp", 120, 36, seedOf("Save"), undefined, 6);
    const offsets = pointsOf(stroke!.d).map(([x, y]) => distanceToRoundedRect(x, y, 120, 36, 6));
    expect(Math.max(...offsets)).toBeGreaterThan(0.1);
  });

  test("a box too small to draw in gets no stamp", () => {
    expect(sketchStrokes("stamp", 0, 0, 1)).toEqual([]);
  });
});

describe("Button stamp", () => {
  test("primary is the solid accent stamp in light", async () => {
    laidOut(120, 36);
    const container = mount(createElement(Button, { label: "Save", kind: "primary" }));
    await settle();
    const path = container.querySelector("[role='button'] svg path") as SVGPathElement | null;
    expect(path).not.toBeNull();
    expect(path!.getAttribute("fill")).toBe(lightColors.accent);
    expect(path!.getAttribute("d")).toBe(sketchStrokes("stamp", 120, 36, seedOf("Save"), undefined, 6)[0]!.d);
  });

  test("primary is the solid cream stamp in dark, since accent is a pale violet there", async () => {
    widthIs(1440);
    laidOut(120, 36);
    const container = mount(
      createElement(ThemeProvider, { scheme: "dark", children: createElement(Button, { label: "Save", kind: "primary" }) }),
    );
    await settle();
    const path = container.querySelector("[role='button'] svg path") as SVGPathElement;
    expect(path.getAttribute("fill")).toBe(darkColors.text);
    expect(path.getAttribute("fill")).not.toBe(darkColors.accent);
  });

  test("every other kind is the hollow ink outline: no fill, a 1.25 stroke", async () => {
    laidOut(120, 36);
    const container = mount(createElement(Button, { label: "Cancel", kind: "quiet" }));
    await settle();
    const path = container.querySelector("[role='button'] svg path") as SVGPathElement;
    expect(path.getAttribute("fill")).toBe("none");
    expect(path.getAttribute("stroke-width")).toBe("1.25");
  });

  test("an icon button is not stamped", async () => {
    laidOut(36, 36);
    const container = mount(createElement(Button, { label: "More", kind: "icon", icon: () => null }));
    await settle();
    expect(container.querySelector("[role='button'] svg path")).toBeNull();
  });
});
