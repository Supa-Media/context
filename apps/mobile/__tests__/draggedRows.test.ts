/**
 * @jest-environment jsdom
 */

/**
 * A HELD ROW LIFTS AND THE OTHERS MAKE ROOM (UI guide, section 6, Swipes).
 *
 * SABOTAGE: counting only the folder, not its open children, fails "an open
 * folder".
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("convex/react", () => ({
  useQuery: () => undefined,
  useQueries: () => ({}),
  useMutation: () => async () => null,
  useAction: () => async () => null,
}));

const { FileTree } = require("../features/console/files/FileTree") as typeof import("../features/console/files/FileTree");
import { roomFor } from "../features/console/files/treeRoom";
import { liftDragged } from "../features/design/dragLift";
import type { Theme } from "../features/design/theme";

type Row = Parameters<typeof FileTree>[0]["rows"][number];
const row = (path: string): Row => ({
  kind: "folder",
  key: path,
  path,
  name: path,
  label: path.slice(path.lastIndexOf("/") + 1),
  depth: path.split("/").length - 1,
  expanded: false,
  selected: false,
  markerIsDefault: true,
  readOnly: false,
});
const ROWS = ["a", "b", "b/1", "b/2", "c", "d"].map(row);
const movedBy = (carried: string[], path: string, zone: "above" | "below" | "into") =>
  Object.fromEntries(roomFor(ROWS, carried, { path, zone }).moved);

describe("the rows make room", () => {
  test("dragged down, the rows it passes close up behind it", () => {
    expect(movedBy(["a"], "c", "below")).toEqual({ b: -1, "b/1": -1, "b/2": -1, c: -1 });
  });

  test("dragged up, they open a gap in front of it", () => {
    expect(movedBy(["d"], "b", "above")).toEqual({ b: 1, "b/1": 1, "b/2": 1, c: 1 });
  });

  test("an open folder takes its children, and the room is as tall as all of them", () => {
    expect(movedBy(["b"], "c", "below")).toEqual({ c: -3 });
    expect([...roomFor(ROWS, ["b"], null).held]).toEqual(["b", "b/1", "b/2"]);
  });

  test("into a folder, with several rows, or over itself, nothing moves", () => {
    expect(movedBy(["a"], "c", "into")).toEqual({});
    expect(movedBy(["a", "d"], "c", "below")).toEqual({});
    expect(movedBy(["b"], "b/1", "below")).toEqual({});
  });
});

describe("the tree while a row is in the air", () => {
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
  });
  const draw = (carried: string[], dropTarget: { path: string; zone: "above" | "below" } | null) => {
    if (root === null) root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => root!.render(createElement(FileTree, { rows: ROWS, onSelect: () => {}, onToggle: () => {}, carried, dropTarget, gap: dropTarget })));
  };
  const inRow = (label: string) => {
    let node = [...document.querySelectorAll<HTMLElement>("[aria-label]")].find((each) => each.getAttribute("aria-label")!.startsWith(`${label}, folder`))!;
    while (node.parentElement !== null && !node.style.transform && !node.style.opacity && node.style.pointerEvents === "") node = node.parentElement;
    return node;
  };

  test("a row makes way by the height of a row, and the held one is gone", () => {
    draw(["a"], { path: "c", zone: "below" });
    expect(inRow("c").style.transform).toBe("translateY(-29px)");
    expect(inRow("a").style.pointerEvents).toBe("none");
    expect(inRow("a").style.opacity).toBe("0");
  });

  test("picked up and not over a place yet, it is only faint, and nothing moves", () => {
    draw(["a"], null);
    expect(inRow("a").style.opacity).toBe("0.4");
    expect(inRow("c").style.transform).toBe("translateY(0px)");
  });

  test("put down, every row is where it belongs with no slide left to run", () => {
    draw(["a"], { path: "c", zone: "below" });
    draw([], null);
    expect(document.body.innerHTML).not.toContain("translateY");
    expect(document.body.innerHTML).not.toContain("transition-duration");
  });
});

test("what follows the pointer is the row itself, lifted, and is off the page a moment later", async () => {
  const node = document.body.appendChild(document.createElement("div"));
  node.textContent = "harbor";
  jest.spyOn(node, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 200, height: 28 } as DOMRect);
  const setDragImage = jest.fn();
  liftDragged({ dataTransfer: { setDragImage }, clientX: 30, clientY: 30 } as unknown as DragEvent, node, {
    colors: { menuSurface: "rgb(1, 2, 3)" },
    shadows: { popup: "0 1px 2px red" },
  } as Theme);
  const [frame, x, y] = setDragImage.mock.calls[0] as [HTMLElement, number, number];
  const copy = frame.firstElementChild as HTMLElement;
  expect([copy.textContent, copy.style.boxShadow, copy.style.transform]).toEqual(["harbor", "0 1px 2px red", "scale(1.02)"]);
  expect([x, y]).toEqual([60, 50]);
  await new Promise((done) => setTimeout(done, 5));
  expect(frame.isConnected).toBe(false);
});
