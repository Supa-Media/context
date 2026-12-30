/**
 * @jest-environment jsdom
 */
import { describe, expect, jest, test } from "@jest/globals";

/** What the Trash page draws when its list is refused or a restore fails (`TrashView`). */

jest.mock("convex/react", () => ({ useAction: () => jest.fn(), useQuery: () => undefined }));

import { createElement, type ComponentProps } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { TrashView } from "../features/console/trash/TrashPage";
import { trashCopy, type TrashItem } from "../features/console/trash/trashCopy";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 29);
const item = (path: string): TrashItem => ({ trash: `.trash/${path}`, path, kind: "file", at: NOW, eraseAt: NOW + 20 * DAY, byYou: true, byName: null, notes: 1 });

function draw(props: Partial<ComponentProps<typeof TrashView>>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const nothing = () => {};
  act(() => root.render(createElement(TrashView, { compact: false, listing: undefined, restored: [], restoring: null, now: NOW, onRestore: nothing, onOpen: nothing, onClose: nothing, ...props })));
  const text = container.textContent ?? "";
  const count = (id: string) => container.querySelectorAll(`[data-testid="${id}"]`).length;
  const found = { text, rows: count("trash-row"), restored: count("trash-restored"), empty: count("trash-empty"), failure: count("trash-failure") };
  act(() => root.unmount());
  container.remove();
  return found;
}

describe("a list that failed", () => {
  test("refused: the line, none of the list, and still the row put back from here", () => {
    const seen = draw({ refused: true, listing: { keepDays: 30, items: [item("a.md")], more: false }, restored: [item("b.md")] });
    expect(seen).toMatchObject({ rows: 0, restored: 1, failure: 1, empty: 0 });
  });

  test("refused with nothing put back: only the line, and never that the trash is empty", () => {
    const seen = draw({ refused: true });
    expect(seen).toMatchObject({ rows: 0, restored: 0, failure: 1, empty: 0 });
  });

  test("a restore that failed over a list now empty says both", () => {
    const seen = draw({ failure: "It is not there any more.", listing: { keepDays: 30, items: [], more: false } });
    expect(seen).toMatchObject({ failure: 1, empty: 1 });
    expect(seen.text).toContain(trashCopy.empty);
  });
});
