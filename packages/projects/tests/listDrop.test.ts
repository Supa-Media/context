/**
 * @jest-environment jsdom
 */

/**
 * A project dropped on another project's row in the List. By priority it takes that row's priority; by status, owner or
 * area the page says to use the group's header. The old List did nothing at all.
 *
 * Sabotage: drop the row's `onDrop` in `ProjectList.tsx` or `ListProject.tsx`, or pass `onHeader` with it, and this fails.
 */
import { afterEach, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { FolderItem } from "@context/sdk/folder";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { DROP_FINISHED_NOTE, DROP_HEADER_NOTE } from "../screens/logic/dropPlans";
import type { ProjectGroupBy } from "../screens/logic/projectFilters";
import { ProjectList } from "../screens/ProjectList";

afterEach(() => void (document.body.innerHTML = ""));

const NOW = new Date(2026, 11, 30, 12).getTime();
const project = (name: string, status: string, properties: Record<string, unknown>) =>
  ({ path: `projects/${name}`, target: `projects/${name}`, kind: "folder", label: name, title: name, status, updatedAt: NOW, properties }) as unknown as FolderItem;
const ITEMS = [
  project("oven", "in progress", { priority: "p0", owner: "@ada", area: "kitchen" }),
  project("menu", "to do", { priority: "p0", owner: "@bo", area: "floor" }),
  project("permit", "to do", { priority: "p1", owner: "@bo", area: "floor" }),
  project("rota", "to do", { priority: "p3" }),
  project("terrace", "to do", {}),
  project("till", "done", { priority: "p1" }),
];

/** What a drop of `from` on `to`'s row wrote and said. */
async function dropped(from: string, to: string, { by = "priority", width = 1280, reader = false }: { by?: ProjectGroupBy; width?: number; reader?: boolean } = {}) {
  const did: string[] = [];
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () =>
    root.render(
      createElement(ProjectList, {
        items: ITEMS, rows: [], by, filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, pageWidth: width,
        statusWords: ["to do", "in progress", "done"], doneWords: ["done"], onOpen: () => undefined,
        write: reader ? null : (item, key, value) => void did.push(`${item.path} ${key}: ${value}`),
        say: (words) => void did.push(`said: ${words}`),
      }),
    ),
  );
  const row = (name: string) => [...box.querySelectorAll<HTMLElement>('[data-testid="folder-row"]')].find((node) => node.textContent!.toLowerCase().includes(name))!;
  const held = new Map<string, string>();
  const send = (kind: string, node: HTMLElement) =>
    act(() => void node.dispatchEvent(Object.assign(new Event(kind, { bubbles: true, cancelable: true }), {
      dataTransfer: { get types() { return [...held.keys()]; }, setData: (type: string, words: string) => held.set(type, words), getData: (type: string) => held.get(type) ?? "", setDragImage: () => undefined },
    })));
  send("dragstart", row(from));
  send("dragover", row(to));
  send("drop", row(to));
  send("dragend", row(from));
  act(() => root.unmount());
  return did;
}

test.each([1280, 700, 390])("by priority, it takes the row's priority at %d wide", async (width) => {
  expect(await dropped("oven", "permit", { width })).toEqual(["projects/oven priority: p1"]);
  expect(await dropped("oven", "rota", { width })).toEqual(["projects/oven priority: p3"]);
  expect(await dropped("oven", "terrace", { width })).toEqual(["projects/oven priority: null"]);
  expect(await dropped("oven", "menu", { width })).toEqual([]);
  expect(await dropped("oven", "oven", { width })).toEqual([]);
});

test("on a finished project it writes nothing and says how to finish one", async () => {
  expect(await dropped("oven", "till")).toEqual([`said: ${DROP_FINISHED_NOTE}`]);
});

test.each(["status", "owner", "area"] as const)("by %s, it says to use the group's header", async (by) => {
  expect(await dropped("oven", "menu", { by })).toEqual([`said: ${DROP_HEADER_NOTE}`]);
  expect(await dropped("menu", "permit", { by })).toEqual([]);
});

test("somebody who may only read moves nothing", async () => {
  expect(await dropped("oven", "permit", { reader: true })).toEqual([]);
});
