/**
 * A long menu scrolls inside itself, and scrolling it does not close it; the Delegate menu lists the area owner's
 * own bots first (Sayo, 2026-12-08: "i can't even scroll to see my own bots").
 */

import { describe, expect, test } from "@jest/globals";
import { fixedAt, scrollDismisses } from "../features/design/components/menuGeometry";
import { ownersBotsFirst } from "../features/console/files/folderPage/areas/seat";

const box = (holds: readonly unknown[]) => ({ contains: (node: never) => holds.includes(node) });

describe("a menu taller than the window", () => {
  test("its box scrolls the rows past the clamp instead of clipping them", () => {
    const style = fixedAt({ left: 10, top: 10, width: 240, height: 400 }) as unknown as Record<string, unknown>;
    expect(style.maxHeight).toBe(400);
    expect(style.overflowY).toBe("auto");
  });

  test("scrolling the menu's own list keeps it open; scrolling the page closes it", () => {
    const row = {};
    const subRow = {};
    const page = {};
    expect(scrollDismisses(row, [box([row]), null])).toBe(false);
    expect(scrollDismisses(subRow, [box([row]), box([subRow])])).toBe(false);
    expect(scrollDismisses(page, [box([row]), box([subRow])])).toBe(true);
    expect(scrollDismisses(page, [null, undefined])).toBe(true);
    // The document itself scrolling (target is the document, outside every box) still closes it.
    expect(scrollDismisses(null, [box([row])])).toBe(true);
  });
});

describe("the Delegate menu's bots", () => {
  const whose: Record<string, string> = { Finance: "@seyi", Pablo: "@shyoh", Hermes: "@seyi", Muse: "@shyoh", Pipeline: "" };
  const belongsTo = (bot: string) => whose[bot] ?? "";
  const bots = ["Finance", "Pablo", "Hermes", "Muse", "Pipeline"];

  test("the owner's own bots come first, each half in its order", () => {
    expect(ownersBotsFirst(bots, "@shyoh", belongsTo)).toEqual(["Pablo", "Muse", "Finance", "Hermes", "Pipeline"]);
    expect(ownersBotsFirst(bots, " @SHYOH ", belongsTo)).toEqual(["Pablo", "Muse", "Finance", "Hermes", "Pipeline"]);
  });

  test("no owner, or an owner with no bots, leaves the order as it was", () => {
    expect(ownersBotsFirst(bots, null, belongsTo)).toEqual(bots);
    expect(ownersBotsFirst(bots, "@ada", belongsTo)).toEqual(bots);
  });
});
