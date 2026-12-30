/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { DeviceNotes } from "../features/console/shared/DeviceNotes";
import type { DeviceAnswer } from "../features/console/shared/deviceSource";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-router", () => ({
  useFocusEffect: (cb: () => void) => jest.requireActual<typeof import("react")>("react").useEffect(cb, [cb]),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => mockMint,
}));
const mockMint = Object.assign(async () => ({ accessToken: "test" }), {
  socketScope: {},
});
const mockList = jest.fn<() => Promise<DeviceAnswer>>();
const mockWrite = jest.fn<(...args: unknown[]) => Promise<DeviceAnswer>>();
const mockRead = jest.fn<() => Promise<DeviceAnswer>>();
jest.mock("../features/console/shared/deviceSource", () => ({
  deviceSource: () => ({ list: mockList, read: mockRead, write: mockWrite }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const press = (id: string) => act(async () => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
const note = {
  kind: "note",
  id: "one",
  name: "Plan.md",
  path: "Plan.md",
} as const;
const props = {
  endpoint: "https://gateway.example.test/mcp",
  workspaces: [{ id: "team", displayName: "Team", slug: "team" }],
  onBack: jest.fn(),
};
async function render(editable = false) {
  jest.useFakeTimers();
  document.body.appendChild(container);
  root = createRoot(container);
  mockList.mockResolvedValue({
    kind: "shares",
    shares: ["first"],
    editable: editable ? ["first"] : [],
  });
  await act(async () => root.render(createElement(DeviceNotes, props)));
  expect(mockList).not.toHaveBeenCalled();
  await press("device-workspace");
  await press("device-share");
}
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
  jest.resetAllMocks();
});
test("read-only Markdown stays inert, and revocation clears the displayed note", async () => {
  mockRead
    .mockResolvedValueOnce({ kind: "entries", entries: [note] })
    .mockResolvedValueOnce({
      kind: "note",
      entry: note,
      markdown: "<img src='external'>",
    })
    .mockResolvedValue({ kind: "denied" });
  await render();
  await press("device-item");
  expect(container.querySelector('[data-testid="device-edit"]')).toBeNull();
  expect(container.textContent).toContain("<img src='external'>");
  expect(container.querySelector("img[src=external]")).toBeNull();
  await act(async () => jest.advanceTimersByTimeAsync(15000));
  expect(container.textContent).not.toContain("external");
  expect(container.textContent).toContain("Access ended");
});
test("losing a workspace drops an in-flight read and any late answer", async () => {
  let finish!: (value: DeviceAnswer) => void;
  mockRead.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await render();
  await act(async () => root.render(createElement(DeviceNotes, { ...props, workspaces: [] })));
  await act(async () => finish({ kind: "entries", entries: [note] }));
  expect(container.textContent).not.toContain("Plan.md");
});
test("when a computer goes offline, show a retry instead of cached notes", async () => {
  mockRead.mockResolvedValueOnce({ kind: "offline" }).mockResolvedValueOnce({ kind: "entries", entries: [note] });
  await render();
  expect(container.textContent).toContain("computer");
  await press("device-retry");
  expect(container.textContent).toContain("Plan.md");
});
test("switching accounts in the same workspace never replays the old share selection", async () => {
  mockRead.mockResolvedValue({ kind: "entries", entries: [note] });
  await render();
  expect(container.textContent).toContain("Plan.md");
  mockMint.socketScope = {};
  await act(async () => root.render(createElement(DeviceNotes, props)));
  expect(container.textContent).not.toContain("Plan.md");
  expect(mockRead).toHaveBeenCalledTimes(1);
});

const loaded = {
  kind: "note",
  entry: { ...note, version: 7 },
  markdown: "Original",
} as const;
async function edit() {
  mockRead.mockResolvedValueOnce({ kind: "entries", entries: [note] }).mockResolvedValue(loaded);
  await render(true);
  await press("device-item");
  await press("device-edit");
  const input = container.querySelector<HTMLTextAreaElement>("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "My draft");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("saving submits the observed version once and refreshes the shared note", async () => {
  await edit();
  mockWrite.mockResolvedValue({
    kind: "written",
    entry: { ...note, version: 8 },
  });
  mockRead.mockResolvedValue({
    ...loaded,
    markdown: "My draft",
    entry: { ...note, version: 8 },
  });
  await press("device-submit");
  expect(mockWrite).toHaveBeenCalledWith("first", { op: "save", id: note.id, expected: 7, markdown: "My draft" }, expect.anything());
  expect(container.textContent).toContain("My draft");
  expect(container.querySelector("textarea")).toBeNull();
});

test("a stale save leaves the draft intact, never silently rebases, and revocation clears it", async () => {
  await edit();
  mockWrite.mockResolvedValue({ kind: "conflict" });
  mockRead.mockResolvedValue({
    ...loaded,
    markdown: "Their edit",
    entry: { ...note, version: 8 },
  });
  await press("device-submit");
  await act(async () => jest.advanceTimersByTimeAsync(15000));
  expect(container.querySelector("textarea")?.value).toBe("My draft");
  expect(container.textContent).toContain("Their edit");
  expect(mockWrite).toHaveBeenCalledTimes(1);
  mockRead.mockResolvedValue({ kind: "denied" });
  await act(async () => jest.advanceTimersByTimeAsync(15000));
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).toContain("Access ended");
});

test("a lost reply does not queue or repeat a write", async () => {
  await edit();
  mockWrite.mockResolvedValue({ kind: "uncertain" });
  mockRead.mockResolvedValue({ kind: "offline" });
  await press("device-submit");
  await act(async () => jest.advanceTimersByTimeAsync(20000));
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).not.toContain("Plan.md");
  mockRead.mockResolvedValue(loaded);
  await press("device-recheck");
  expect(container.querySelector("textarea")?.value).toBe("My draft");
  expect(mockWrite).toHaveBeenCalledTimes(1);
});

test("creating a note requires opening a shared folder", async () => {
  const folder = { ...note, kind: "folder", id: "folder", name: "Plans" } as const;
  mockRead.mockResolvedValueOnce({ kind: "entries", entries: [folder] }).mockResolvedValue({ kind: "entries", entries: [] });
  await render(true);
  expect(container.querySelector('[data-testid="device-new-note"]')).toBeNull();
  await press("device-item");
  await press("device-new-note");
  const input = container.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "March");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  mockWrite.mockResolvedValue({ kind: "written", entry: { ...note, version: 1 } });
  await press("device-submit");
  expect(mockWrite).toHaveBeenCalledWith("first", { op: "create", kind: "note", name: "March.md", markdown: "", parent: "folder" }, expect.anything());
});

test("deletion requires confirmation and the original version", async () => {
  mockRead.mockResolvedValueOnce({ kind: "entries", entries: [note] }).mockResolvedValueOnce({ ...loaded, entry: { ...loaded.entry, parent: "folder" } })
    .mockResolvedValue({ kind: "entries", entries: [] });
  await render(true);
  await press("device-item");
  await press("device-delete");
  expect(mockWrite).not.toHaveBeenCalled();
  mockWrite.mockResolvedValue({ kind: "written" });
  await press("device-submit");
  expect(mockWrite).toHaveBeenCalledWith("first", { op: "delete", id: note.id, expected: 7 }, expect.anything());
  expect(container.textContent).toContain("Deleted");
});

test("a share that disappears while editing hides the draft and the title until an authorized read", async () => {
  await edit();
  mockRead.mockResolvedValue({ kind: "offline" });
  await act(async () => jest.advanceTimersByTimeAsync(11000));
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).not.toContain("Plan.md");
  mockRead.mockResolvedValue({ kind: "denied" });
  await press("device-recheck");
  expect(container.textContent).toContain("Access ended");
  expect(container.querySelector("textarea")).toBeNull();
});

test("token rotation hides the draft during a fresh read without replaying the write", async () => {
  await edit();
  let resolve!: (answer: DeviceAnswer) => void;
  mockRead.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  mockWrite.mockResolvedValue({ kind: "reauth" });
  await press("device-submit");
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).not.toContain("Plan.md");
  await act(async () => resolve(loaded));
  expect(container.querySelector("textarea")?.value).toBe("My draft");
  expect(mockWrite).toHaveBeenCalledTimes(1);
});
