/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement as h, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FolderRow } from "../features/console/files/FolderRow";
import { BoardCard } from "../features/console/files/folderPage/BoardCard";
import { SyncSheet } from "../features/console/files/SyncSheet";
import { pendingMarks } from "../features/console/files/pendingMarks";
import type { FolderListSource } from "../features/console/files/listBlock/model";
import { endSession } from "../features/offline/epoch";
import { memoryStore } from "../features/offline/memory";
import { changeStore } from "../features/offline/changes/changeStore";
import { sendWaiting, waitingLists } from "../features/offline/changes/waitingLists";
import { useWaitingChanges } from "../features/offline/changes/useWaitingChanges";
import { withWaitingRows } from "../features/offline/changes/WaitingRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../features/offline/deviceFirst", () => ({ deviceFirst: () => true }));
jest.mock("../features/offline/store", () => ({ openStore: () => mockDevice }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
}));

const workspaceId = "ws";
const title = "Oven";
const path = "tasks/Oven.md";
const noteId = "oven";
const change = { id: "a", at: 1, noteId, path, key: "status", was: "Open", value: "Done" };
const asked = { ...change, theirs: "Parked" };
const refused = { ...change, refused: "read only" };
const other = { ...change, id: "b", at: 2, path: "tasks/Tiles.md", noteId: "tiles" };
const listed = { complete: true, notes: [{ path, noteId, properties: { status: "Open" } }] };
let mockDevice = memoryStore();
let store = changeStore(mockDevice, workspaceId);
let online = true;
let root: Root;
let mounts = 0;
const open = jest.fn();
beforeEach(() => {
  endSession();
  mockDevice = memoryStore();
  store = changeStore(mockDevice, workspaceId);
  online = true;
  mounts = 0;
  open.mockClear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});
function source(base: FolderListSource = { load: async () => listed }) {
  let next = 0;
  return waitingLists(base, {
    workspaceId, store, online: () => online, mine: () => true, send: () => {}, newId: () => "edit" + ++next,
  });
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0));

test.each(["late success", "lost reply after signal drops"])("an unrelated queued status cannot hide a quick undo: %s", async outcome => {
  await store.add(other);
  const lookup = gate();
  const save = gate();
  let text = "---\nstatus: Open\n---\nBody\n";
  const direct = jest.fn(async (_path: string, _key: string, value: string | null) => {
    if (value === "Done") {
      await save.promise;
      text = text.replace("Open", "Done");
    }
    return online ? null : "That change could not be saved.";
  });
  const folder = source({ load: async () => { await lookup.promise; return listed; }, setProperty: direct });
  const first = folder.setProperty!(path, "status", "Done");
  const undo = folder.setProperty!(path, "status", "Open");
  await turn();
  lookup.release();
  expect(await undo).toBeNull();
  expect(direct).toHaveBeenCalledTimes(1);
  online = outcome === "late success";
  save.release();
  await first;
  expect((await store.list()).filter(edit => edit.noteId === noteId)).toMatchObject([{ value: "Open", tried: "Done" }]);
  online = true;
  await sendWaiting(workspaceId, store, {
    read: async id => id === noteId ? { noteId, path, text, etag: "v2" } : null,
    write: async (_, next) => { text = next; return "saved"; },
  });
  expect(text).toContain("status: Open");
  expect(await store.list()).toEqual([other]);
});

test("a slow save cannot make a second note wait for a folder read", async () => {
  const save = gate();
  const load = jest.fn(() => new Promise<never>(() => {}));
  const direct = jest.fn(async (at: string) => {
    if (at === path) await save.promise;
    return null;
  });
  const folder = source({ load, setProperty: direct });
  const first = folder.setProperty!(path, "status", "Done");
  await turn();
  const second = folder.setProperty!(other.path, "status", "Parked");
  await turn();
  expect(direct.mock.calls.map(([at]) => at)).toEqual([path, other.path]);
  expect(load).not.toHaveBeenCalled();
  save.release();
  await Promise.all([first, second]);
});

function Trail() {
  useEffect(() => { mounts++; }, []);
  return h("button", null, "Parked");
}
const row = h(FolderRow, {
  row: { path, name: title + ".md", kind: "file", visibility: "team", inherited: "team", readOnly: false, exception: false },
  onSelect: open, trail: h(Trail),
});
const card = h(BoardCard, {
  item: {
    path, target: path, kind: "note", creates: false, title, label: title, status: "Parked", noted: false,
    properties: { status: "Parked" }, lede: null, updatedAt: null, priority: null, progress: null,
  },
  actions: {
    onOpen: open, choices: () => [], onChoose: null, statusMenu: [], toneOf: () => "in-progress" as const,
    onEditStatuses: null, onPlaceStatus: null,
  },
  now: 1, compact: true, done: false, lifted: false, onLift: () => {},
});
const byId = (id: string) => document.querySelector<HTMLElement>('[data-testid="' + id + '"]')!;
const byLabel = (label: string) => document.querySelector<HTMLElement>('[aria-label="' + label + '"]')!;
async function press(target: HTMLElement) {
  expect(target).not.toBeNull();
  await act(async () => { target.focus(); target.click(); });
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
}

test.each([
  { action: "Choose", entry: asked },
  { action: "Dismiss", entry: refused },
])("$action sits outside the row and restores focus without remounting its control", async ({ action, entry }) => {
  await store.add(entry);
  const page = { workspaceId, source: source(), people: [] };
  await act(async () => root.render(withWaitingRows(page, undefined, row)));
  const link = byId("folder-row");
  const button = byLabel(action + ": " + title);
  expect(link.contains(button)).toBe(false);
  expect(link.parentElement!.contains(button)).toBe(true);
  expect(link.textContent).not.toMatch(/You picked|Not saved/);
  await act(async () => button.parentElement!.click());
  expect(open).not.toHaveBeenCalled();
  await press(button);
  if (action === "Choose") await press(byLabel("Keep Parked"));
  expect(await store.list()).toEqual([]);
  expect(mounts).toBe(1);
  expect(document.activeElement).toBe(link);
});

test.each([
  { value: "Done", words: "Not saved: Done" },
  { value: null, words: "Not saved" },
])("a card says $words and restores focus after Dismiss", async ({ value, words }) => {
  await store.add({ ...refused, value });
  const page = { workspaceId, source: source(), people: [] };
  await act(async () => root.render(withWaitingRows(page, undefined, card)));
  const drawn = byId("folder-card");
  expect(drawn.parentElement?.textContent?.match(/Not saved[^·]*·\s*Dismiss/)?.[0].replace(/\s*·\s*/, " · ")).toBe(words + " · Dismiss");
  await press(byLabel("Dismiss: " + title));
  expect(open).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(drawn);
});

function Sheet({ move }: { move?: boolean }) {
  const changes = useWaitingChanges(workspaceId);
  if (!changes.length && !move) return null;
  const pending = pendingMarks([], {
    changes, workspaceId,
    ops: move ? [{
      kind: "move", id: "move", path: other.path, to: "tasks/Floor.md", state: "pending",
      baseEtag: "base", queuedAt: 1, updatedAt: 1, attempts: 0,
    }] : [],
  });
  const whole = { pending: move ? 1 : 0, conflicted: 0, rejected: 0 };
  const counts = pending.countsWithFields?.(whole) ?? whole;
  return h(SyncSheet, {
    sync: { reachability: "online", durable: true, hasWaitingFields: changes.length > 0, counts },
    pending, save: null, onOpen: open, onDismiss: () => {},
  });
}

test.each([
  { action: "Choose", entry: asked },
  { action: "Dismiss", entry: refused },
])("the next line gets focus after $action in the sheet", async ({ action, entry }) => {
  await store.addMany([entry, { ...other, theirs: "Parked" }]);
  await act(async () => root.render(h(Sheet)));
  await press(byId("sync-note-" + path));
  if (action === "Choose") await press(byLabel("Keep Parked"));
  expect(await store.list()).toMatchObject([{ path: other.path }]);
  expect(document.activeElement).toBe(byId("sync-note-" + other.path));
});

test("dismissing the only field in the sheet passes focus to a pending rename", async () => {
  await store.add(refused);
  await act(async () => root.render(h(Sheet, { move: true })));
  await press(byId("sync-note-" + path));
  expect(await store.list()).toEqual([]);
  const rename = byId("sync-op-move").querySelector('[role="button"]');
  expect(rename).not.toBeNull();
  expect(document.activeElement).toBe(rename);
});
