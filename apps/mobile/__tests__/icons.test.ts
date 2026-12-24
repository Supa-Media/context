/**
 * @jest-environment jsdom
 */

import { describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The icon set, drawn by one brush in Context blue (Dev, 2026-12-24).
 *
 * A drawing that renders nothing looks like a control that renders nothing, and
 * nothing about that is loud: a missing icon is air inside a button that still
 * has its accessible name. So this walks `ICON_NAMES` (the list is a value for
 * exactly this reason) and holds every icon to what the component claims: it
 * draws something, it is exactly the size it was asked for, its strokes stay in
 * the box, it is decorative, and it says which icon it is.
 */

const { Icon, ICON_NAMES, strokeFor } =
  require("../features/design/components/Icon") as typeof import("../features/design/components/Icon");
const { iconStrokes } =
  require("../features/design/components/icons/strokes") as typeof import("../features/design/components/icons/strokes");
const { lightColors, darkColors } = require("../features/design/tokens/colors") as typeof import("../features/design/tokens/colors");

function mount(name: (typeof ICON_NAMES)[number], props: { size?: number; color?: string } = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(createElement(Icon, { name, size: 20, ...props })));
  return {
    box: host.firstElementChild as HTMLElement,
    svg: host.querySelector("svg")!,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

/** Every point a path passes through or is pulled toward; relative steps are only the dabs' own. */
function points(d: string): number[] {
  return [...d.split("l")[0]!.matchAll(/-?\d*\.?\d+/g)].map((match) => Number(match[0]));
}

describe("every icon in the set", () => {
  test.each(ICON_NAMES)("%s draws at least one stroke, and none twice", (name) => {
    const strokes = iconStrokes(name).map((stroke) => stroke.d);
    expect(strokes.length).toBeGreaterThan(0);
    expect(new Set(strokes).size).toBe(strokes.length);
  });

  test.each(ICON_NAMES)("%s stays inside its box", (name) => {
    for (const { d } of iconStrokes(name)) {
      for (const at of points(d)) {
        expect(at).toBeGreaterThanOrEqual(0);
        expect(at).toBeLessThanOrEqual(100);
      }
    }
  });

  test.each(ICON_NAMES)("%s is the size it was asked for, decorative, and says which icon it is", (name) => {
    const { box, svg, unmount } = mount(name, { size: 22 });
    const { width, height } = getComputedStyle(box);
    expect([width, height, svg.getAttribute("width")]).toEqual(["22px", "22px", "22"]);
    expect(svg.getAttribute("viewBox")).toBe("0 0 100 100");
    expect(box.getAttribute("aria-hidden")).toBe("true");
    expect(box.getAttribute("data-icon")).toBe(name);
    unmount();
  });
});

describe("one brush", () => {
  test("a small icon is drawn heavier, so its lines do not thin out", () => {
    expect([strokeFor(14), strokeFor(16)]).toEqual([12, 12]);
    expect([strokeFor(18), strokeFor(24), strokeFor(40)]).toEqual([10.5, 10.5, 10.5]);
  });

  test("the same icon is the same drawing every time", () => {
    expect(iconStrokes("folder")).toBe(iconStrokes("folder"));
  });

  test("it is Context blue unless the control says otherwise", () => {
    const plain = mount("folder");
    expect([lightColors.accent, darkColors.accent].some((blue) => plain.box.innerHTML.toLowerCase().includes(blue.toLowerCase()))).toBe(true);
    plain.unmount();
    const red = mount("trash", { color: "rgb(1, 2, 3)" });
    expect(red.box.innerHTML).toContain("rgb(1, 2, 3)");
    red.unmount();
  });
});
