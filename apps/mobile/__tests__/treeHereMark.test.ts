/**
 * @jest-environment jsdom
 */

/**
 * The open note is marked by a highlighter behind its name, not by a washed
 * row or an accent bar (UI guide 4-layout-and-panels), and a note with
 * something new under it has a bold name instead of a dot.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { FileTree } from "../features/console/files/FileTree";
import type { TreeRow } from "../features/console/files/tree";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
});

const NOTE: TreeRow = {
  kind: "file",
  key: "plan.md",
  path: "plan.md",
  name: "plan.md",
  label: "plan",
  depth: 0,
  expanded: false,
  selected: false,
  marker: undefined,
  markerIsDefault: true,
  readOnly: false,
};

const OPEN: TreeRow = { ...NOTE, key: "notes.md", path: "notes.md", name: "notes.md", label: "notes", selected: true };

function render(rows: TreeRow[], markedPaths?: Set<string>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() =>
    root.render(
      createElement(FileTree, {
        rows,
        markedPaths,
        onSelect: () => {},
        onToggle: () => {},
      } as never),
    ),
  );
  return container;
}

function rowFor(container: HTMLElement, label: string): HTMLElement {
  const el = container.querySelector(`[aria-label^='${label}']`);
  if (el === null) throw new Error(`no row ${label}`);
  return el as HTMLElement;
}

describe("the open note in the file tree", () => {
  test("its name sits on the highlighter, and no other row does", () => {
    const container = render([NOTE, OPEN]);
    expect(container.querySelectorAll("[data-testid='tree-here']")).toHaveLength(1);
    expect(rowFor(container, "notes").querySelector("[data-testid='tree-here']")).not.toBeNull();
    expect(rowFor(container, "plan").querySelector("[data-testid='tree-here']")).toBeNull();
  });

  test("a folder is never marked, even when it is the selected row (Sayo, 2026-12-23)", () => {
    const folder: TreeRow = { ...NOTE, kind: "folder", key: "bots", path: "bots", name: "bots", label: "bots", selected: true };
    const container = render([folder, NOTE]);
    expect(container.querySelectorAll("[data-testid='tree-here']")).toHaveLength(0);
  });
});

describe("a row with something new under it", () => {
  test("gets a bold name and no dot, and keeps the ', new' label", () => {
    const container = render([NOTE], new Set(["plan.md"]));
    const row = rowFor(container, "plan");
    expect(row.getAttribute("aria-label")).toBe("plan, new");
    // The name is drawn bold (weight 600) from the injected stylesheet, and
    // there is no 5pt dot child in the row.
    const name = Array.from(row.querySelectorAll("div,span")).find((el) => el.textContent === "plan");
    expect(name).toBeDefined();
    expect(getComputedStyle(name as Element).fontWeight).toBe("600");
    const dots = Array.from(row.querySelectorAll("div")).filter((el) => {
      const cs = getComputedStyle(el);
      return cs.width === "5px" && cs.height === "5px";
    });
    expect(dots).toHaveLength(0);
  });
});
