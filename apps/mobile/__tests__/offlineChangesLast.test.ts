/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BoardCard } from "../features/console/files/folderPage/BoardCard";
import { endSession } from "../features/offline/epoch";
import { memoryStore } from "../features/offline/memory";
import { changeStore } from "../features/offline/changes/changeStore";
import { sendWaiting, waitingLists } from "../features/offline/changes/waitingLists";
import { useWaitingChanges } from "../features/offline/changes/useWaitingChanges";
import { withWaitingRows } from "../features/offline/changes/WaitingRow";
import { ConflictDialog } from "../features/offline/changes/ConflictDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../features/offline/deviceFirst", () => ({ deviceFirst: () => true }));
jest.mock("../features/offline/store", () => ({ openStore: () => mockDevice }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
}));

const workspaceId = "ws";
const title = "Order the oven";
const path = "tasks/oven.md";
const noteId = "oven";
const change = { id: "a", at: 1, noteId, path, key: "status", was: "Open", value: "Done" };
const asked = { ...change, theirs: "Parked" };
const load = async () => ({ complete: true, notes: [{ path, noteId, properties: { status: "Open" } }] });
let mockDevice = memoryStore();
let store = changeStore(mockDevice, workspaceId);
let root: Root;
const open = jest.fn();
beforeEach(() => {
  endSession();
  mockDevice = memoryStore();
  store = changeStore(mockDevice, workspaceId);
  open.mockClear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

test.each([
  { picks: ["Done", "Open"], last: "Open" },
  { picks: ["Done", "Review"], last: "Review" },
  { picks: ["Review", "Done", "Parked"], last: "Parked" },
])("when the signal returns between quick picks $picks, $last wins without a question", async ({ picks, last }) => {
  let online = false;
  let next = 0;
  const saved: string[] = [];
  let text = "---\nstatus: Open\n---\nBody\n";
  const folder = waitingLists({
    load,
    setProperty: async (_, __, value) => {
      text = "---\nstatus: " + value + "\n---\nBody\n";
      return null;
    },
    // The last press is already waiting for the previous press to finish.
    // Restore the signal as soon as that earlier edit reaches local storage.
    remember: async () => {
      const [entry] = await store.list();
      if (entry) saved.push(String(entry.value));
      if (saved.length === picks.length - 1) online = true;
    },
  }, {
    workspaceId, store, online: () => online, mine: () => true, send: () => {}, newId: () => String(++next),
  });
  const results = await Promise.all(picks.map(value => folder.setProperty!(path, "status", value)));
  expect(results).toEqual(picks.map(() => null));
  expect(saved.slice(0, picks.length - 1)).toEqual(picks.slice(0, -1));
  expect(online).toBe(true);
  const sent = await sendWaiting(workspaceId, store, {
    read: async () => ({ noteId, path, text, etag: "v2" }),
    write: async (_, next) => { text = next; return "saved"; },
  });
  expect(sent.left).toEqual([]);
  expect(await store.list()).toEqual([]);
  expect(text).toContain("status: " + last);
});

function Board() {
  const [entry] = useWaitingChanges(workspaceId);
  const status = entry?.theirs === undefined && entry?.value === "Done" ? "Done" : "Parked";
  const card = h(BoardCard, {
    item: {
      path, target: path, kind: "note", creates: false, title, label: title, status, noted: false,
      properties: { status }, lede: null, updatedAt: null, priority: null, progress: null,
    },
    actions: {
      onOpen: open, choices: () => [], onChoose: null, statusMenu: [], toneOf: () => "in-progress" as const,
      onEditStatuses: null, onPlaceStatus: null,
    },
    now: 1, compact: true, done: status === "Done", lifted: false, onLift: () => {},
  });
  return h("div", null, ["Parked", "Done"].map(column =>
    h("section", { key: column, id: column }, status === column ? card : null)));
}

async function drawBoard() {
  const source = waitingLists({ load }, {
    workspaceId, store, online: () => false, mine: () => true, send: () => {}, newId: () => "next",
  });
  await act(async () => root.render(withWaitingRows({ workspaceId, source, people: [] }, undefined, h(Board))));
}
const button = (label: string) => document.querySelector<HTMLElement>('[aria-label="' + label + '"]')!;
async function press(label: string) {
  const target = button(label);
  expect(target).not.toBeNull();
  await act(async () => { target.focus(); target.click(); });
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
}

test("Use Done gives focus to the replacement card in the Done column", async () => {
  await store.add(asked);
  await drawBoard();
  const prior = document.querySelector('#Parked [data-testid="folder-card"]')!;
  expect(prior).not.toBeNull();
  await press("Choose: " + title);
  await press("Use Done");
  expect(prior.isConnected).toBe(false);
  const moved = document.querySelector('#Done [data-testid="folder-card"]');
  expect(moved).not.toBeNull();
  expect(document.activeElement).toBe(moved);
  expect(open).not.toHaveBeenCalled();
});

test.each([
  { action: "Choose", entry: asked, words: "You picked Done" },
  { action: "Dismiss", entry: { ...change, refused: "read only" }, words: "Not saved: Done" },
])("the card says $words and a press beside $action leaves it closed", async ({ action, entry, words }) => {
  await store.add(entry);
  await drawBoard();
  const frame = document.querySelector('[data-testid="folder-card-drag"]')!;
  const link = frame.querySelector('[data-testid="folder-card"]')!;
  const target = button(action + ": " + title);
  expect(frame.contains(target)).toBe(true);
  expect(link.contains(target)).toBe(false);
  expect(frame.textContent).toContain(words);
  expect(link.textContent).not.toContain(words);
  await act(async () => target.parentElement!.click());
  expect(open).not.toHaveBeenCalled();
  expect(await store.list()).toEqual([entry]);
});

test("a failed answer explains that the same choice can be retried", async () => {
  await act(async () => root.render(h(ConflictDialog, {
    change: asked, title, say: (_, value) => String(value), onClose: () => {},
    onAnswer: async () => { throw new Error("storage is full"); },
  })));
  await press("Use Done");
  const error = document.querySelector<HTMLElement>('[role="alert"]')!;
  expect(error.textContent).toBe("That change could not be saved. Try again.");
  expect(getComputedStyle(error).marginTop).toBe("12px");
});
