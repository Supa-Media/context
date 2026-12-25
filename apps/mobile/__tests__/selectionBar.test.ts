/**
 * @jest-environment jsdom
 */
/**
 * The small bar with Comment and Ask Tex (`files/comments/selectionBar.ts`):
 * where it goes over a table's cell, and what its buttons say. Dev, 2026-12-24,
 * on a bar that lay over the column's name: "i also really hate the look of
 * this popup".
 */
import { describe, expect, test } from "@jest/globals";
import { barButtons, cellBarPlace, type BarTool } from "../features/console/files/comments/selectionBar";
import { darkShadows, lightShadows } from "../features/design/tokens/shadows";

const BAR = { width: 224, height: 36 };
const HEAD_BOTTOM = 100;
const at = (row: number, left: number) => ({ top: HEAD_BOTTOM + row * 35, bottom: HEAD_BOTTOM + (row + 1) * 35, left, right: left + 96 });

describe("where a cell's bar goes", () => {
  test("above the cell, at its right edge", () => {
    const cell = at(2, 400);
    const place = cellBarPlace(cell, BAR, { headBottom: HEAD_BOTTOM, left: 0 });
    expect(place.top + BAR.height).toBeLessThan(cell.top);
    expect(place.left + BAR.width).toBe(cell.right);
  });

  test("in the second row it covers the first, and only a hair of the header", () => {
    expect(cellBarPlace(at(1, 400), BAR, { headBottom: HEAD_BOTTOM, left: 0 }).top).toBeGreaterThanOrEqual(HEAD_BOTTOM - 4);
  });

  test("below the cell in the first row, so the column's name stays readable", () => {
    const cell = at(0, 400);
    expect(cellBarPlace(cell, BAR, { headBottom: HEAD_BOTTOM, left: 0 }).top).toBeGreaterThan(cell.bottom);
  });

  test("never starts left of the table", () => {
    expect(cellBarPlace(at(2, 20), BAR, { headBottom: HEAD_BOTTOM, left: 20 }).left).toBe(20);
  });
});

describe("its buttons", () => {
  test("say what they do, and run it", () => {
    const ran: BarTool[] = [];
    const nodes = barButtons((tool) => ran.push(tool), { tex: true, shortcuts: false });
    const buttons = nodes.filter((node) => node.tagName === "BUTTON");
    expect(buttons.map((node) => node.textContent)).toEqual(["Comment", "Ask Tex"]);
    for (const node of buttons) node.click();
    expect(ran).toEqual(["comment", "tex"]);
  });

  test("with no Tex in the note there is one button and no line", () => {
    expect(barButtons(() => undefined, { tex: false, shortcuts: true })).toHaveLength(1);
  });
});

test("the bar has a drawn edge in both schemes, so it never melts into the page", () => {
  for (const shadows of [lightShadows, darkShadows]) expect(shadows.bubble.split(",")[0]).toMatch(/0 0 0 1px|inset/);
});
