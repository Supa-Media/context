/**
 * @jest-environment jsdom
 */

import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { CreateWorkspaceScreen } from "../features/workspace/CreateWorkspaceScreen";

const mockOpen = jest.fn<(id: string) => Promise<void>>();
const mockReplace = jest.fn();
const mockCloud = jest.fn();
const mockStart = jest.fn<(_args: unknown) => Promise<void>>(async () => undefined);
let mockConnected = false;
jest.mock("../features/console/storage/useLocalHosting", () => ({
  ...jest.requireActual<typeof import("../features/console/storage/useLocalHosting")>("../features/console/storage/useLocalHosting"),
  useLocalHosting: () => mockOpen,
}));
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
jest.mock("expo-router", () => ({ useRouter: () => ({ canGoBack: () => true, back: mockBack, replace: mockReplace }) }));
jest.mock("convex/react", () => ({
  useAction: () => mockMutation,
  useMutation: () => mockMutation,
  useQueries: (spec: { availability?: unknown }) => {
    if (spec.availability) mockAvailability(spec.availability);
    if ("status" in spec) {
      mockCloud();
      return { status: {
        free: true, freeManagedAvailable: true, freeManagedEligible: true, currency: "usd",
        priceCents: 500, interval: "month", selected: { managedStorage: false, fastSearch: false },
      } };
    }
    if ("binding" in spec) return { binding: mockConnected ? { status: "connected" } : null };
    return { availability: { available: true, normalized: "local-acme" } };
  },
  useConvex: () => ({ mutation: (_fn: unknown, args: unknown) => mockStart(args) }),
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
  mockConnected = false;
  jest.clearAllMocks();
});
const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => find(id)!.click());

test.each([null, { shell: { platform: "macos" } }, { shell, openLocalWorkspaces: mockOpen }, { shell: { ...shell, platform: "windows" } }])(
  "keeps the shared flow without a capable computer shell (%p)",
  (bridge) => {
    render(bridge);
    expect(container.textContent).toContain("New shared workspace");
    expect(find("workspace-location-mac")).toBeNull();
    expect(find("workspace-slug")).not.toBeNull();
  },
);

function enterName() {
  act(() => {
    const input = find("workspace-display-name");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Local Acme");
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("This computer uses the shared identity, and retries hosting without claiming a second name", async () => {
  render({ shell, hostLocalWorkspace: mockOpen });
  expect(container.textContent).toContain("Context Cloud");
  expect(container.textContent).toContain("This computer");
  expect((find("workspace-location-cloud") as HTMLInputElement).checked).toBe(true);
  expect(find("workspace-location-mac")!.getAttribute("aria-label")).toBe("This computer, experimental");
  expect(find("workspace-location-cloud")!.getAttribute("aria-label")).toBe("Context Cloud");
  await press("workspace-location-mac");
  expect(container.textContent).toContain("You can move it later, either way, in Settings, Hosting.");
  await press("workspace-location-continue");
  expect(mockOpen).not.toHaveBeenCalled();
  enterName();
  expect(mockAvailability).toHaveBeenCalled();
  mockMutation.mockImplementationOnce(async () => ({ workspaceId: "ws1", slug: "local-acme" }));
  mockOpen.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce(undefined);
  await press("workspace-name-submit");
  expect(mockMutation.mock.calls).toEqual([[{ kind: "shared", slug: "local-acme", displayName: "Local Acme" }]]);
  expect(mockOpen.mock.calls).toEqual([["ws1"]]);
  expect(mockReplace).not.toHaveBeenCalled();
  expect(container.textContent).toContain("@local-acme is saved");
  await press("workspace-local-retry");
  expect(mockOpen.mock.calls).toEqual([["ws1"], ["ws1"]]);
  expect(mockMutation).toHaveBeenCalledTimes(1);
  expect(mockCloud).not.toHaveBeenCalled();
  expect(mockStart).not.toHaveBeenCalled();
  expect(mockReplace).toHaveBeenCalledWith(expect.stringContaining("local-acme"));
});

test("the web starts Cloud once for the new id and waits for a connected binding before layout", async () => {
  render(null);
  enterName();
  mockMutation.mockImplementationOnce(async () => ({ workspaceId: "ws2", slug: "local-acme" }));
  await press("workspace-name-submit");
  expect(mockStart).toHaveBeenCalledWith({ workspaceId: "ws2" });
  expect(container.textContent).not.toMatch(/bucket|S3/i);
  expect(find("workspace-preset")).toBeNull();
  mockConnected = true;
  act(() => root.render(createElement(CreateWorkspaceScreen)));
  expect(find("workspace-preset")).not.toBeNull();
  expect(mockStart).toHaveBeenCalledTimes(1);
  expect(mockOpen).not.toHaveBeenCalled();
});

test("changing the location keeps the unclaimed name", async () => {
  render({ shell, hostLocalWorkspace: mockOpen });
  await press("workspace-location-continue");
  enterName();
  await press("workspace-new-back");
  await press("workspace-location-mac");
  await press("workspace-location-continue");
  expect((find("workspace-display-name") as HTMLInputElement).value).toBe("Local Acme");
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockMutation).not.toHaveBeenCalled();
});

test("a browser on a computer starts on the cloud form without a picker", () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "platform");
  Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  try {
    render(null);
    expect(find("workspace-display-name")).not.toBeNull();
    expect(container.textContent).not.toMatch(/This computer|Where should it live/);
    expect(container.querySelector('input[type="radio"]')).toBeNull();
  } finally {
    if (original) Object.defineProperty(navigator, "platform", original);
    else Reflect.deleteProperty(navigator, "platform");
  }
});

test("the choice says when other devices reach a workspace on this computer, before it is picked", async () => {
  render({ shell, hostLocalWorkspace: mockOpen });
  expect(container.textContent).toContain("Works offline. Other devices reach it while it’s awake.");
  await press("workspace-location-mac");
  expect(container.textContent).toContain(
    "You can move it later, either way, in Settings, Hosting.",
  );
  expect(mockMutation).not.toHaveBeenCalled();
  expect(mockAvailability).not.toHaveBeenCalled();
});
