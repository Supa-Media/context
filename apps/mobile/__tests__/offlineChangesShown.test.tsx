/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FolderRow } from "../features/console/files/FolderRow";
import { BoardCard } from "../features/console/files/folderPage/BoardCard";
import { RowExtrasProvider, rowExtras } from "../features/console/files/folderPage/rowExtras";
import type { ItemActions } from "../features/console/files/folderPage/items";
import type { FolderItem } from "../features/console/files/folderPage/model";
import type { FileEntry } from "../features/console/files/types";
import { SyncPill, SyncSheet } from "../features/console/files/SyncSheet";
import { pendingMarks } from "../features/console/files/pendingMarks";
import { memoryStore } from "../features/offline/memory";
import { endSession } from "../features/offline/epoch";
import { changeStore } from "../features/offline/changes/changeStore";
import { waitingLists } from "../features/offline/changes/waitingLists";
import type { PropertyChange } from "../features/offline/changes/propertyChanges";
import { WaitingRows } from "../features/offline/changes/WaitingRow";
import { useWaitingChanges } from "../features/offline/changes/useWaitingChanges";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
}));
jest.mock("../features/offline/deviceFirst", () => ({ deviceFirst: () => mockPhone }));
jest.mock("../features/offline/store", () => ({ openStore: () => mockDevice }));

let mockPhone = true;
let mockDevice = memoryStore();
let store = changeStore(mockDevice, "ws");
const title = "Order the oven";
const path = "tasks/Order the oven.md";
const file: FileEntry = {
  path, name: "Order the oven.md", kind: "file", visibility: "team", inherited: "team", exception: false, readOnly: false,
};
const item: FolderItem = {
  path, target: path, kind: "note", creates: false, title, label: title, status: "Parked", noted: false,
  properties: { status: "Parked" }, lede: null, updatedAt: null, priority: null, progress: null,
};
const pick: PropertyChange = { id: "one", noteId: "oven", path, key: "status", was: "Open", value: "Done", at: 1 };
const asked = { ...pick, theirs: "Parked" };
const owner = { ...pick, key: "owner", id: "two", was: null, value: "Ada", at: 2 };
const refused = { ...owner, refused: "read only" };
const open = jest.fn();
const actions: ItemActions = {
  onOpen: open, choices: () => [], onChoose: null, statusMenu: [], toneOf: value => value === "Done" ? "done" : "in-progress",
  onEditStatuses: null, onPlaceStatus: null,
};
let root: Root;
let container: HTMLElement;
beforeEach(() => {
  endSession();
  mockPhone = true;
  mockDevice = memoryStore();
  store = changeStore(mockDevice, "ws");
  open.mockClear();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});
async function draw(view: ReactElement) {
  await act(async () => root.render(view));
}
const byId = (id: string) => document.querySelector<HTMLElement>('[data-testid="' + id + '"]');
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-describedby]');
async function press(label: string) {
  const target = document.querySelector<HTMLElement>('[aria-label="' + label + '"]');
  expect(target).not.toBeNull();
  await act(async () => target!.click());
}


function localLists() {
  return waitingLists({
    load: async () => ({ notes: [{ noteId: pick.noteId, path, properties: { status: "Open" } }], complete: true }),
    setProperty: async () => "Offline",
  }, {
    workspaceId: "ws", store, online: () => false, mine: () => true, send: () => {}, newId: () => "next",
  });
}
const row = <FolderRow row={file} onSelect={open} />;
const card = <BoardCard item={item} actions={actions} now={1} compact done={false} lifted={false} onLift={() => {}} />;

test("a row and a card follow one shared read and hear edits made on another list", async () => {
  const source = localLists();
  const read = jest.spyOn(mockDevice, "get");
  const seen: (readonly PropertyChange[])[] = [];
  function Watch() {
    seen.push(useWaitingChanges("ws"));
    return null;
  }
  await draw(<WaitingRows workspaceId="ws" answer={source.waiting.answer}>
    <Watch /><Watch />{row}{card}
  </WaitingRows>);
  expect(read).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).not.toContain("Waiting to sync");
  await act(async () => { expect(await source.setProperty!(path, "status", "Done")).toBeNull(); });
  expect(seen.at(-1)).toMatchObject([{ value: "Done" }]);
  expect(byId("folder-row")?.parentElement?.textContent).toContain("Waiting to sync");
  expect(byId("folder-card")?.parentElement?.textContent).toContain("Waiting to sync");
});

test("the row shows a question before a refusal, keeps it open when unmounted and allows dismissal", async () => {
  await store.addMany([refused, asked]);
  const source = localLists();
  const rows = (show: boolean) => <WaitingRows workspaceId="ws" answer={source.waiting.answer}>
    {show && <FolderRow row={file} onSelect={open} sync="conflict" />}
  </WaitingRows>;
  await draw(rows(true));
  expect(document.body.textContent).toContain("You picked Done");
  expect(byId("sync-mark-conflict")).toBeNull();
  await press("Choose: " + title);
  expect(open).not.toHaveBeenCalled();
  expect(dialog()?.textContent).toContain("Which status?");
  await draw(rows(false));
  expect(byId("folder-row")).toBeNull();
  expect(dialog()?.textContent).toContain(title);
  await press("Keep Parked");
  await draw(rows(true));
  expect(dialog()).toBeNull();
  expect(document.body.textContent).toContain("Not saved");
  await press("Dismiss: " + title);
  expect(open).not.toHaveBeenCalled();
  expect(await store.list()).toEqual([]);
  expect(document.body.textContent).not.toContain("Dismiss");
});

test("the card answers one question at a time, without opening the note", async () => {
  await store.addMany([asked, { ...owner, theirs: "Jon" }]);
  await draw(<WaitingRows workspaceId="ws" answer={localLists().waiting.answer}>{card}</WaitingRows>);
  await press("Choose: " + title);
  expect(dialog()?.textContent).toContain("Which status?");
  await press("Use Done");
  expect(dialog()).toBeNull();
  expect(byId("folder-card")?.parentElement?.textContent).toContain("You picked Ada");
  await press("Choose: " + title);
  expect(dialog()?.textContent).toContain("Which owner?");
  await press("Keep Jon");
  expect(open).not.toHaveBeenCalled();
  expect(await store.list()).toMatchObject([{ value: "Done", was: "Parked" }]);
});

test("a project row represents the folder's front note, not every note underneath it", async () => {
  const project = { ...file, name: "Kitchen", path: "tasks/Kitchen", kind: "folder" as const };
  const target = project.path + "/overview.md";
  const extras = rowExtras([{ ...item, path: project.path, label: "Kitchen", target, kind: "folder" }],
    actions.toneOf, name => ({ kind: "person", name }));
  await store.addMany([{ ...asked, path: project.path + "/other.md" }, { ...pick, path: target, id: "front", noteId: "front" }]);
  await draw(<WaitingRows workspaceId="ws" answer={localLists().waiting.answer}>
    <RowExtrasProvider extras={extras}><FolderRow row={project} onSelect={open} /></RowExtrasProvider>
  </WaitingRows>);
  expect(document.body.textContent).toContain("Waiting to sync");
  expect(document.body.textContent).not.toContain("Choose");
});

test("the browser adds no element and reads no queue even when the phone has an edit", async () => {
  mockPhone = false;
  await store.add(asked);
  const read = jest.spyOn(mockDevice, "get");
  await draw(<>{row}{card}</>);
  const plain = container.innerHTML;
  const seen: (readonly PropertyChange[])[] = [];
  function Watch() {
    seen.push(useWaitingChanges("ws"));
    return null;
  }
  await draw(<WaitingRows workspaceId="ws" answer={localLists().waiting.answer}><Watch /><Watch />{row}{card}</WaitingRows>);
  expect(seen[0]).toEqual([]);
  expect(seen[0]).toBe(seen[1]);
  expect(container.innerHTML).toBe(plain);
  expect(read).not.toHaveBeenCalled();
});

test.each([
  { entry: pick, text: "1 note waiting to sync", pending: 1 },
  { entry: asked, text: "1 note needs you", pending: 0 },
  { entry: refused, text: "1 note needs you", pending: 0 },
])("the pill says $text for one note in both queues", async ({ entry, text, pending }) => {
  const changes = [entry, { ...pick, key: "due", id: "another", was: null, value: "tomorrow" }];
  const marks = pendingMarks([{ path, state: "pending", queuedAt: 1 }], { changes, workspaceId: "ws" });
  const counts = marks.countsWithFields!({ pending: 1, conflicted: 0, rejected: 0 });
  expect(counts.pending).toBe(pending);
  expect(counts.pending + counts.conflicted + counts.rejected).toBe(1);
  expect([...marks.queued, ...marks.conflicted]).toEqual([path]);
  await draw(<SyncPill sync={{ reachability: "online", durable: true, hasWaitingFields: true, counts }} save={null} onPress={() => {}} />);
  expect(byId("sync-pill")?.textContent).toBe(text);
});

test("the sheet lists the title once, and pressing it asks instead of opening the note", async () => {
  await store.addMany([owner, asked]);
  const pending = pendingMarks([], { changes: await store.list(), workspaceId: "ws" });
  const counts = pending.countsWithFields!({ pending: 0, conflicted: 0, rejected: 0 });
  const sync = { reachability: "online", durable: true, hasWaitingFields: true, counts } as const;
  await draw(<SyncSheet sync={sync} pending={pending} save={null} onOpen={open} onDismiss={() => {}} />);
  const sheet = byId("sync-sheet")!;
  expect(sheet.textContent?.split(title)).toHaveLength(2);
  expect(sheet.textContent).not.toMatch(/open each|open the note/i);
  const line = Array.from(sheet.querySelectorAll<HTMLElement>('[role="button"]')).find(node => node.textContent?.includes(title));
  expect(line).toBeDefined();
  await act(async () => line!.click());
  expect(open).not.toHaveBeenCalled();
  expect(dialog()?.textContent).toContain("Which status?");
  await press("Keep Parked");
  expect(dialog()).toBeNull();
  expect(await store.list()).toEqual([owner]);
});

test("opening a rename leaves the refused field on the renamed row until Dismiss", async () => {
  await store.add(refused);
  const to = "tasks/Range.md";
  const pending = pendingMarks([], {
    changes: await store.list(), workspaceId: "ws", localPathOf: () => to,
    ops: [{ kind: "move", path, to, state: "pending", baseEtag: "base", id: "move", queuedAt: 1, updatedAt: 1, attempts: 0 }],
  });
  const counts = pending.countsWithFields!({ pending: 1, conflicted: 0, rejected: 0 });
  await draw(<WaitingRows workspaceId="ws" answer={localLists().waiting.answer} fieldFor={pending.stateFor.fieldFor}>
    <FolderRow row={{ ...file, path: to, name: "Range.md" }} onSelect={open} />
    <SyncSheet sync={{ reachability: "online", durable: true, counts }} pending={pending}
      save={null} onOpen={open} onDismiss={() => {}} />
  </WaitingRows>);
  expect(byId("folder-row")?.parentElement?.textContent).toContain("Dismiss");
  await act(async () => byId("sync-op-move")!.querySelector<HTMLElement>('[role="button"]')!.click());
  expect(open).toHaveBeenCalledWith(to);
  expect(await store.list()).toEqual([refused]);
  await act(async () => byId("sync-note-" + to)!.click());
  expect(await store.list()).toEqual([]);
});
