/**
 * @jest-environment jsdom
 */

/**
 * The Indexes view's rows, rendered: on a pointer they are kit table rows
 * under the kit head, column for column, and a row says whether it is open.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({
  useQuery: () => undefined,
  useQueries: () => ({}),
  useMutation: () => async () => null,
  useAction: () => async () => null,
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { IndexRows } from "../features/admin/IndexRows";
import type { IndexCell, WorkspaceIndexes } from "../features/admin/searchIndexes";

const ready: IndexCell = { health: "ok", label: "Ready", figure: "9,412", progress: null, problem: null, tiers: null };
const working: IndexCell = { health: "working", label: "Indexing", figure: "340 of 1,204", progress: { done: 340, total: 1204 }, problem: null, tiers: null };
const stuck: IndexCell = { health: "stuck", label: "Retrying", figure: null, progress: null, problem: "The search service did not answer", tiers: null };
const row = (slug: string, cells: Partial<WorkspaceIndexes>): WorkspaceIndexes =>
  ({ workspaceId: slug, slug, files: ready, fast: ready, meaning: ready, archived: false, changedAt: null, meaningRow: null, migrationRow: null, ...cells }) as WorkspaceIndexes;
const ROWS = [row("maya", { fast: working }), row("river-studio", { meaning: stuck })];

/** React Native Web reads the window's size from `documentElement`. */
function widthIs(px: number) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: px, configurable: true });
  Object.defineProperty(window, "innerWidth", { value: px, configurable: true });
  window.dispatchEvent(new Event("resize"));
}

let close: (() => void) | null = null;
afterEach(() => {
  close?.();
  close = null;
  document.body.innerHTML = "";
});

function mount(at: number) {
  widthIs(at);
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  close = () => act(() => root.unmount());
  const nothing = () => {};
  act(() => root.render(createElement(IndexRows, { rows: ROWS, actions: { busy: null, restart: nothing, restartFast: nothing, reseal: nothing } })));
  return box;
}
const opener = (box: HTMLElement) => box.querySelector<HTMLElement>('[data-testid="admin-indexes-open-maya"]')!;

describe("the Indexes rows", () => {
  test("a pointer gets one table whose rows have a cell under every column name", () => {
    const box = mount(1440);
    expect(box.querySelectorAll('[role="table"]')).toHaveLength(1);
    const names = box.querySelectorAll('[role="columnheader"]').length;
    expect(names).toBe(6);
    expect(opener(box).closest('[role="row"]')!.querySelectorAll('[role="cell"]')).toHaveLength(names);
    expect(box.textContent).toContain("The search service did not answer");
  });

  test("a row says it is open, and shows its detail", () => {
    const box = mount(1440);
    expect(opener(box).getAttribute("aria-expanded")).toBe("false");
    act(() => opener(box).click());
    expect(opener(box).getAttribute("aria-expanded")).toBe("true");
    expect(opener(box).getAttribute("aria-label")).toBe("@maya, hide details");
    expect(box.querySelector('[data-testid="admin-indexes-detail-maya"]')).not.toBeNull();
  });

  test("a row's opener is a native button, which Enter and Space press, and the one stop Tab makes on the row", () => {
    const box = mount(1440);
    const button = opener(box);
    // jsdom does not press a native button by key, as a browser does, so what is held here is that it is one.
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-label")).toBe("@maya, show details");
    const line = button.closest<HTMLElement>('[role="row"]')!;
    expect([line, ...line.querySelectorAll<HTMLElement>("*")].filter((each) => each.tabIndex === 0)).toEqual([button]);
  });

  // jsdom selects nothing by dragging, so what is held is what a browser needs to: no words inside a button,
  // the pointer going through it, and focus left alone until a click is finished.
  test("every cell's words can be selected: none is in a button, and a press alone moves no focus", () => {
    const box = mount(1440);
    const button = opener(box);
    const line = button.closest<HTMLElement>('[role="row"]')!;
    expect(line.textContent).toContain("@maya");
    expect(line.querySelectorAll("button")).toHaveLength(1);
    expect(button.textContent).toBe("");
    expect(getComputedStyle(button).pointerEvents).toBe("none");
    // On mouse down a browser focuses the row, the nearest focusable parent of the words.
    act(() => line.focus());
    expect(document.activeElement).toBe(line);
  });

  test("a finished click on any cell leaves focus on the button, so Space presses it and does not scroll", () => {
    const box = mount(1440);
    const cells = opener(box).closest('[role="row"]')!.querySelectorAll<HTMLElement>('[role="cell"]');
    for (const cell of cells) {
      (document.activeElement as HTMLElement | null)?.blur();
      act(() => cell.click());
      expect(document.activeElement).toBe(opener(box));
    }
  });

  test("a click anywhere on a row opens it, once", () => {
    const box = mount(1440);
    const cells = opener(box).closest('[role="row"]')!.querySelectorAll<HTMLElement>('[role="cell"]');
    act(() => cells[3]!.click());
    expect(opener(box).getAttribute("aria-expanded")).toBe("true");
    act(() => opener(box).click());
    expect(opener(box).getAttribute("aria-expanded")).toBe("false");
  });

  test("a phone keeps its own two lines, and no table", () => {
    const box = mount(390);
    expect(box.querySelector('[role="table"]')).toBeNull();
    expect(opener(box).getAttribute("role")).toBe("button");
    expect(opener(box).textContent).toContain("Fast indexing 340 of 1,204");
  });
});
