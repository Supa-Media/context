/**
 * @jest-environment jsdom
 */

/**
 * A tree row nothing happened to is not drawn again.
 *
 * Rows are counted through `useMapFolderCount`, which a row asks once each
 * time it draws. What must hold beside the saving is that a row left alone
 * still does what the newest handler does: a row that kept an old one would
 * act on the listing, the pick or the drag of an earlier draw.
 *
 * Sabotage: `memo` without `sameRowProps` fails "a redraw with the same rows
 * draws none of them"; handing the rows the handlers themselves fails it too;
 * a `useSteadyHandlers` that keeps the first handlers fails "a row that was
 * not redrawn calls the newest handler".
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockDrawn: string[] = [];
jest.mock("../features/console/map/live/mapCounts", () => ({
  useMapFolderCount: () => {
    mockDrawn.push("row");
    return null;
  },
}));
import { FileTree } from "../features/console/files/FileTree";
import { sameRow } from "../features/console/files/treeRowMemo";
import type { TreeRow } from "../features/console/files/tree";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (path: string, more: Partial<TreeRow> = {}): TreeRow => ({
  kind: "file", key: path, path, name: path, label: path, depth: 0, expanded: false, selected: false, markerIsDefault: true, readOnly: false, ...more,
});
/** Built fresh each time, as `buildTreeRows` does. */
const rows = (selected?: string) => ["a.md", "b.md", "c.md"].map((path) => row(path, { selected: path === selected }));

let root: Root;
let box: HTMLElement;
beforeEach(() => {
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
  mockDrawn = [];
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

type Props = Parameters<typeof FileTree>[0];
const draw = (props: Partial<Props>) => {
  mockDrawn = [];
  // Every handler is a new function each time, as the sidebar's are.
  act(() => root.render(createElement(FileTree, { rows: rows(), onSelect: () => {}, onToggle: () => {}, onIntent: () => {}, onMenu: () => {}, ...props })));
  return mockDrawn.length;
};
const press = (label: string) =>
  act(() => (box.querySelector(`[aria-label="${label}"]`) as HTMLElement).click());

describe("the tree draws only the rows that changed", () => {
  test("a redraw with the same rows draws none of them", () => {
    expect(draw({})).toBe(3);
    expect(draw({})).toBe(0);
  });

  test("opening another note draws the two rows it is about", () => {
    draw({ rows: rows("a.md") });
    expect(draw({ rows: rows("b.md") })).toBe(2);
  });

  test("a mark on one row draws that row", () => {
    draw({});
    expect(draw({ markedPaths: new Set(["b.md"]) })).toBe(1);
    expect(box.querySelector('[aria-label="b.md, new"]')).not.toBeNull();
  });

  test("a drop landing on one row draws that row, and the one it left", () => {
    draw({ dropTarget: { path: "a.md", zone: "above" } });
    expect(draw({ dropTarget: { path: "b.md", zone: "above" } })).toBe(2);
  });
});

describe("a row that was not redrawn", () => {
  test("calls the newest handler", () => {
    const first = jest.fn();
    const second = jest.fn();
    draw({ onSelect: first });
    expect(draw({ onSelect: second })).toBe(0);
    press("a.md");
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith("a.md");
  });

  test("is drawn again when a handler appears or goes, because it draws differently without one", () => {
    draw({});
    expect(draw({ onIconPress: () => {} })).toBe(3);
    expect(draw({ onIconPress: undefined })).toBe(3);
  });

  test("is drawn again when whether it may be dragged changes", () => {
    const drag = (may: boolean) => ({
      onDragStart: () => {}, onDragOver: () => {}, onDragLeave: () => {}, onDrop: () => {}, onDragEnd: () => {}, canDrag: () => may, canDrop: () => false,
    });
    draw({ drag: drag(false) });
    expect(draw({ drag: drag(false) })).toBe(0);
    expect(draw({ drag: drag(true) })).toBe(3);
  });
});

test("rows are the same when every field is, and a field gone is a difference", () => {
  expect(sameRow(row("a.md", { size: 1 }), row("a.md", { size: 1 }))).toBe(true);
  expect(sameRow(row("a.md", { size: 1 }), row("a.md", { size: 2 }))).toBe(false);
  expect(sameRow(row("a.md", { marker: "team" }), row("a.md"))).toBe(false);
});
