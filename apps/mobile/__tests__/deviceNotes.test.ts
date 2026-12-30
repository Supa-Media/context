/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { DeviceNotes } from "../features/console/shared/DeviceNotes";
import type { DeviceAnswer } from "../features/console/shared/deviceSource";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({ useFocusEffect: (cb: () => void) => jest.requireActual<typeof import("react")>("react").useEffect(cb, [cb]) }));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
const mockMint = Object.assign(async () => ({ accessToken: "test" }), { socketScope: {} });
const mockList = jest.fn<() => Promise<DeviceAnswer>>();
const mockRead = jest.fn<() => Promise<DeviceAnswer>>();
jest.mock("../features/console/shared/deviceSource", () => ({
  deviceSource: () => ({ list: mockList, read: mockRead }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const press = (id: string) => act(async () => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
const note = { kind: "note", id: "one", name: "Plan.md", path: "Plan.md" } as const;
const props = { endpoint: "https://gateway.example.test/mcp", workspaces: [{ id: "team", displayName: "Team", slug: "team" }], onBack: jest.fn() };
async function render() {
  jest.useFakeTimers();
  document.body.appendChild(container);
  root = createRoot(container);
  mockList.mockResolvedValue({ kind: "shares", shares: ["first"] });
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
    .mockResolvedValueOnce({ kind: "note", entry: note, markdown: "<img src='external'>" })
    .mockResolvedValue({ kind: "denied" });
  await render();
  await press("device-item");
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
