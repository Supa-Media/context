/** @jest-environment jsdom */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { FolderRow } from "../features/console/files/FolderRow";
import { OwnerFace } from "../features/console/files/folderPage/Glyphs";
import type { FolderListSource } from "../features/console/files/listBlock/model";
import { endSession } from "../features/offline/epoch";
import { memoryStore } from "../features/offline/memory";
import { changeStore } from "../features/offline/changes/changeStore";
import { sendWaiting, waitingLists } from "../features/offline/changes/waitingLists";
import { withWaitingRows } from "../features/offline/changes/WaitingRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../features/offline/deviceFirst", () => ({ deviceFirst: () => mockPhone }));
jest.mock("../features/offline/store", () => ({ openStore: () => mockDevice }));

const path = "tasks/a.md";
const noteId = "a";
const workspaceId = "tasks";
const load = async () => ({ complete: true, notes: [{ path, noteId, properties: { status: "open" } }] });
let mockPhone = true;
let mockDevice = memoryStore();
beforeEach(() => {
  endSession();
  mockDevice = memoryStore();
  mockPhone = true;
});

function setup(readFolder: FolderListSource["load"] = load) {
  const store = changeStore(mockDevice, workspaceId);
  let online = true;
  let number = 0;
  let start!: () => void, finish!: (reply: string | null) => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const response = new Promise<string | null>(resolve => { finish = resolve; });
  const direct = jest.fn(async (_path: string, _key: string, value: string | null) => {
    start();
    return value === "done" ? response : null;
  });
  const send = jest.fn();
  const source = waitingLists({ load: readFolder, setProperty: direct }, {
    workspaceId, store, online: () => online, mine: () => true, send, newId: () => "pick" + ++number,
  });
  return {
    store, source, started, finish, direct, send,
    signal: (connected: boolean) => { online = connected; },
    pick: (value: string) => source.setProperty!(path, "status", value),
  };
}

const cases = ["open", "review"].flatMap(value => [true, false].flatMap(reconnected =>
  [true, false].map(landed => ({ value, reconnected, landed }))));

test.each(cases)("lost reply after picking $value, reconnected=$reconnected, landed=$landed", async ({
  value, reconnected, landed,
}) => {
  const folder = setup();
  const first = folder.pick("done");
  await folder.started;
  folder.signal(false);
  expect(await folder.pick(value)).toBeNull();
  const latest = [{ noteId, key: "status", was: "open", tried: "done", value }];
  expect(await folder.store.list()).toMatchObject(latest);

  let text = "---\nstatus: " + (landed ? "done" : "open") + "\n---\nBody\n";
  const read = jest.fn(async () => ({ path, noteId, text, etag: "v2" }));
  const write = jest.fn(async (_path: string, next: string) => {
    text = next;
    return "saved" as const;
  });
  const retry = () => sendWaiting(workspaceId, folder.store, { read, write });
  folder.signal(reconnected);
  if (reconnected) {
    await retry();
    expect(read).not.toHaveBeenCalled();
  }
  folder.finish("That change could not be saved.");
  await first;
  expect(await folder.store.list()).toMatchObject(latest);
  if (reconnected) expect(folder.send).toHaveBeenCalled();
  folder.signal(true);
  expect((await retry()).left).toEqual([]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(!landed && value === "open" ? 0 : 1);
  expect(text).toContain("status: " + value);
  expect(await folder.store.list()).toEqual([]);
});

test("a folder read that never answers cannot hold up an ordinary online edit", async () => {
  const blocked = jest.fn(async () => new Promise<never>(() => {}));
  const folder = setup(blocked);
  const result = folder.pick("done");
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(folder.direct).toHaveBeenCalledTimes(1);
  expect(blocked).not.toHaveBeenCalled();
  folder.finish(null);
  expect(await result).toBeNull();
});

test("two quick online picks without an id reach the same field in order", async () => {
  const folder = setup();
  const first = folder.pick("done");
  expect(await folder.pick("review")).toBeNull();
  expect(folder.direct).toHaveBeenCalledTimes(1);
  expect(await folder.store.list()).toMatchObject([{ noteId, value: "review", tried: "done" }]);
  folder.send.mockClear();
  folder.finish(null);
  await first;
  expect(folder.send).toHaveBeenCalled();
  expect(await folder.store.list()).toMatchObject([{ noteId, value: "review", tried: "done" }]);
});

test.each([true, false])("the page mounts once when the host arrives, phone=%s", async phone => {
  mockPhone = phone;
  const read = jest.spyOn(mockDevice, "get");
  const page = { source: setup().source, workspaceId, people: [] };
  const root = createRoot(document.createElement("div"));
  let mounts = 0;
  function Child() {
    useEffect(() => { mounts++; }, []);
    return null;
  }
  try {
    await act(async () => root.render(withWaitingRows(undefined, undefined, createElement(Child))));
    expect(mounts).toBe(1);
    expect(read).not.toHaveBeenCalled();
    await act(async () => root.render(withWaitingRows(page, undefined, createElement(Child))));
    expect(mounts).toBe(1);
    expect(read).toHaveBeenCalledTimes(phone ? 1 : 0);
  } finally {
    act(() => root.unmount());
  }
});

test("an undo follows the listed note when it moves during an ID-less direct save", async () => {
  let current = path;
  const folder = setup(async () => ({
    complete: true, notes: [{ path: current, noteId, properties: { status: "open" } }],
  }));
  await folder.source.load("tasks", false);
  const first = folder.pick("done");
  await folder.started;
  current = "tasks/moved.md";
  folder.signal(false);
  expect(await folder.source.setProperty!(current, "status", "open")).toBeNull();
  folder.signal(true);
  folder.finish("That change could not be saved.");
  await first;
  expect(await folder.store.list()).toMatchObject([{ path: current, noteId, value: "open", tried: "done" }]);
});

test("at 390 the sign sits below the whole name, status and face line", async () => {
  Object.defineProperty(document.documentElement, "clientWidth", { value: 390, configurable: true });
  act(() => { window.dispatchEvent(new Event("resize")); });
  const { source, store } = setup();
  const status = "Waiting on Lin";
  const title = "Order the oven";
  await store.add({ path, noteId, key: "status", value: "In progress", was: "Open", theirs: status, id: "c", at: 1 });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    const row = createElement(FolderRow, {
      row: { path, name: "a.md", kind: "file", visibility: "team", inherited: "team", readOnly: false, exception: false },
      title, onSelect: () => {},
      trail: createElement("div", null, status, createElement(OwnerFace, { face: { kind: "person", name: "Lin" } })),
    });
    await act(async () => root.render(withWaitingRows({ source, workspaceId, people: [] }, undefined, row)));
    const drawn = container.querySelector<HTMLElement>('[data-testid="folder-row"]')!.parentElement!;
    expect(drawn.textContent).toContain("You picked In progress");
    const choose = drawn.querySelector('[aria-label="Choose: ' + title + '"]');
    expect(choose).not.toBeNull();
    // jsdom has no layout. Find the smallest box shared by the title and trailing face.
    let line = drawn.querySelector<HTMLElement>('[data-testid="owner-face-person"]')!;
    while (line && !line.textContent?.includes(title)) line = line.parentElement!;
    expect(line.textContent).toContain(status);
    expect(line.textContent).not.toContain("You picked");
    expect(line.contains(choose)).toBe(false);
    expect(line.compareDocumentPosition(choose!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } finally {
    act(() => root.unmount());
    container.remove();
    Reflect.deleteProperty(document.documentElement, "clientWidth");
    act(() => { window.dispatchEvent(new Event("resize")); });
  }
});
