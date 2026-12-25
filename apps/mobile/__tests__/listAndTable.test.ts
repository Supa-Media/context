/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { nextSort, TableHead, type Column } from "../features/design/components/Table";
import { Button } from "../features/design/components/Button";
import { ListGroup, ListRow } from "../features/design/components/ListRow";
import { sortedItems } from "../features/console/files/folderPage/projects/RankedList";
import { rowWhen } from "../features/console/shared/sharedInbox";
import type { FolderItem } from "../features/console/files/folderPage/model";

/**
 * The one list row and the one table (the approved mock, Dev, 2026-12-24).
 *
 * SABOTAGE: dropping `aria-current` from a picked row fails the first test; making
 * a column with no `sortKey` a button, or losing `aria-sort`, fails the second;
 * sorting a project with no owner to the top fails the third.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let done: (() => void) | null = null;
afterEach(() => done?.());

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  act(() => root.render(element));
  done = () => {
    act(() => root.unmount());
    box.remove();
    done = null;
  };
  return box;
}

const byId = (box: HTMLElement, id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("ListRow", () => {
  test("is one button that says its whole line; the picked one says so; a row with no press is not a button", () => {
    const pressed = jest.fn();
    const box = mount(
      createElement(
        ListGroup,
        { title: "Today", children: null },
        createElement(ListRow, { title: "Tide tables", sub: "From Tomas", side: "25 min", picked: true, onPress: pressed, testID: "a" }),
        createElement(ListRow, { title: "Choir rota", testID: "b" }),
      ),
    );
    expect(byId(box, "a")!.getAttribute("aria-current")).toBe("true");
    expect(byId(box, "a")!.getAttribute("aria-label")).toBe("Tide tables, From Tomas, 25 min");
    act(() => byId(box, "a")!.click());
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(byId(box, "b")!.getAttribute("role")).toBeNull();
    expect(box.querySelector('[role="heading"]')!.textContent).toBe("Today");
  });

  test("a button of the row's own sits beside the row's press: neither holds the other, and each press does one thing", () => {
    const opened = jest.fn();
    const restored = jest.fn();
    const button = createElement(Button, { label: "Restore", kind: "quiet", size: "sm", onPress: restored, testID: "restore" });
    const box = mount(
      createElement(
        ListGroup,
        { children: null },
        createElement(ListRow, { title: "Tide tables", side: "3 days left", button, onPress: opened, testID: "a" }),
        createElement(ListRow, { title: "Choir rota", button: createElement(Button, { label: "Open", kind: "quiet", size: "sm", onPress: restored }), testID: "b" }),
      ),
    );
    const press = byId(box, "a")!;
    const restore = byId(box, "restore")!;
    expect(press.contains(restore)).toBe(false);
    expect(box.querySelector('[role="button"] [role="button"], button button, [role="button"] button')).toBeNull();
    expect(press.getAttribute("aria-label")).toBe("Tide tables, 3 days left");
    act(() => restore.click());
    expect([restored.mock.calls.length, opened.mock.calls.length]).toEqual([1, 0]);
    act(() => press.click());
    expect([restored.mock.calls.length, opened.mock.calls.length]).toEqual([1, 1]);
    expect(byId(box, "b")!.getAttribute("role")).toBeNull();
  });

  /** The group cuts at its rows' edges, so a ring drawn past them showed only its foot (2026-12). */
  test("the keyboard's ring is drawn inside the row, where its group does not cut it", () => {
    const box = mount(createElement(ListGroup, { children: createElement(ListRow, { title: "Tide tables", onPress: () => {}, testID: "a" }) }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    act(() => byId(box, "a")!.focus());
    const ring = [...byId(box, "a")!.children].map((node) => getComputedStyle(node)).find((style) => style.position === "absolute" && style.borderTopWidth === "2px")!;
    for (const side of ["top", "right", "bottom", "left"] as const) expect(Number.parseFloat(ring[side])).toBeGreaterThanOrEqual(1);
  });
});

describe("Table", () => {
  const columns: readonly Column[] = [{ label: "Name", sortKey: "name" }, { label: "Links" }];

  test("a column that sorts is a button, and the one in force says which way", () => {
    const onSort = jest.fn();
    const box = mount(createElement(TableHead, { columns, sorted: { key: "name", dir: "desc" }, onSort }));
    const [name, links] = [...box.querySelectorAll('[role="columnheader"]')];
    expect(name!.getAttribute("aria-sort")).toBe("descending");
    expect(links!.getAttribute("aria-sort")).toBeNull();
    expect(box.querySelectorAll('[role="button"], button')).toHaveLength(1);
    act(() => byId(box, "table-sort-name")!.click());
    expect(onSort).toHaveBeenCalledWith("name");
    expect(nextSort({ key: "name", dir: "asc" }, "name")).toEqual({ key: "name", dir: "desc" });
    expect(nextSort({ key: "name", dir: "desc" }, "owner")).toEqual({ key: "owner", dir: "asc" });
  });

  test("projects sort by a column, with one that has nothing there last either way", () => {
    const item = (name: string, owner: string | null) => ({ path: `projects/${name}.md`, name, title: name, status: "", updatedAt: null, properties: owner === null ? {} : { owner } }) as unknown as FolderItem;
    const items = [item("one", "@lin"), item("two", null), item("three", "@ada")];
    const order = (dir: "asc" | "desc") => sortedItems(items, { key: "owner", dir }, 0).map((each) => each.path.slice(9, -3));
    expect(order("asc")).toEqual(["three", "one", "two"]);
    expect(order("desc")).toEqual(["one", "three", "two"]);
    expect(sortedItems(items, null, 0)).toBe(items);
  });
});

test("a row's time is short: minutes, hours, yesterday, then the day", () => {
  const now = new Date(2026, 11, 24, 15, 0).getTime();
  const ago = (minutes: number) => rowWhen(now - minutes * 60_000, now);
  expect([ago(0), ago(25), ago(120), ago(24 * 60), ago(2 * 24 * 60), ago(20 * 24 * 60)]).toEqual(["Now", "25 min", "2 hr", "Yesterday", "Tue", "Dec 4"]);
});
