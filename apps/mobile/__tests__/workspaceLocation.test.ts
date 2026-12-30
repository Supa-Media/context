/**
 * @jest-environment jsdom
 */

import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { CreateWorkspaceScreen } from "../features/workspace/CreateWorkspaceScreen";

const mockOpen = jest.fn<() => Promise<void>>();
const mockBack = jest.fn();
const mockMutation = jest.fn();
const mockAvailability = jest.fn();
const shell = { platform: "macos", app: "context-desktop" };
let mockBridge: object | null;

jest.mock("@context/desktop-bridge", () => ({
  ...jest.requireActual<typeof import("@context/desktop-bridge")>("@context/desktop-bridge"),
  getDesktopBridge: () => mockBridge,
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ canGoBack: () => true, back: mockBack }) }));
jest.mock("convex/react", () => ({
  useAction: () => mockMutation,
  useMutation: () => mockMutation,
  useQueries: (spec: { availability?: unknown }) => {
    if (spec.availability) mockAvailability(spec.availability);
    return {};
  },
  useConvex: () => undefined,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
function render(bridge: object | null) {
  mockBridge = bridge;
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(CreateWorkspaceScreen)));
}
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.clearAllMocks();
});
const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => find(id)!.click());

test.each([null, { shell: { platform: "macos" } }, { shell: { platform: "windows" }, openLocalWorkspaces: mockOpen }])(
  "keeps the shared flow without a capable Mac shell (%p)",
  (bridge) => {
    render(bridge);
    expect(container.textContent).toContain("New shared workspace");
    expect(find("workspace-location-mac")).toBeNull();
    expect(find("workspace-slug")).not.toBeNull();
  },
);

test("defaults to Cloud and leaves naming to the local window on This Mac", async () => {
  render({ shell, openLocalWorkspaces: mockOpen });
  expect(container.textContent).toContain("Where should your notes live?");
  expect((find("workspace-location-cloud") as HTMLInputElement).checked).toBe(true);
  expect(find("workspace-display-name")).toBeNull();
  await press("workspace-location-mac");
  expect(container.textContent).not.toMatch(/shared workspace|Username|1 of /i);
  expect(container.querySelector("input[type=text]")).toBeNull();
  expect(container.textContent).toContain("Read and edit them offline");
  expect(container.textContent).toContain("Sharing isn’t available yet");
  expect(container.textContent).toContain("awake and online with Context open");
  expect(find("workspace-name-submit")).toBeNull();
  mockOpen.mockResolvedValueOnce(undefined);
  await press("workspace-local-open");
  expect(mockOpen.mock.calls).toEqual([[]]);
  expect(mockMutation).not.toHaveBeenCalled();
  expect(mockAvailability).not.toHaveBeenCalled();
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("a failed handoff stays local and lets the person switch back", async () => {
  render({ shell, openLocalWorkspaces: mockOpen });
  await press("workspace-location-continue");
  act(() => {
    const input = find("workspace-display-name");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Cloud draft");
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(mockAvailability).toHaveBeenCalled();
  await press("workspace-new-back");
  mockAvailability.mockClear();
  await press("workspace-location-mac");
  mockOpen.mockRejectedValueOnce(new Error("unavailable"));
  await press("workspace-local-open");
  expect(container.textContent).toContain("Try again");
  expect(mockBack).not.toHaveBeenCalled();
  expect(mockAvailability).not.toHaveBeenCalled();
  expect(mockOpen.mock.calls).toEqual([[]]);
  expect(mockMutation).not.toHaveBeenCalled();
  await press("workspace-location-cloud");
  await press("workspace-location-continue");
  expect((find("workspace-display-name") as HTMLInputElement).value).toBe("Cloud draft");
  expect(find("workspace-slug")).not.toBeNull();
  expect(container.textContent).not.toContain("Try again");
});

test("a browser on a Mac starts on the cloud form without a picker", () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "platform");
  Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  try {
    render(null);
    expect(find("workspace-display-name")).not.toBeNull();
    expect(container.textContent).not.toMatch(/This Mac|Where should your notes live/);
    expect(container.querySelector('input[type="radio"]')).toBeNull();
  } finally {
    if (original) Object.defineProperty(navigator, "platform", original);
    else Reflect.deleteProperty(navigator, "platform");
  }
});

test("a sharing-capable Mac explains exactly when others can connect", async () => {
  render({ shell, openLocalWorkspaces: mockOpen, deviceSharing: true });
  expect(container.textContent).not.toContain("Others can access");
  await press("workspace-location-mac");
  expect(container.textContent).toContain(
    "Others can access shared notes only while this Mac is awake, online, and running Context. You can always work offline.",
  );
  expect(container.textContent).not.toContain("Sharing isn’t available yet");
  expect(mockMutation).not.toHaveBeenCalled();
  expect(mockAvailability).not.toHaveBeenCalled();
});
