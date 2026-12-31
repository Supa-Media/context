/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { LocalHostingRow } from "../features/console/storage/LocalHostingRow";
import { WorkspaceHosting } from "../features/console/storage/WorkspaceHosting";

const mockHost = jest.fn(async (_workspaceId: string, _approval: string) => {});
const mockMint = jest.fn(async (_input: unknown) => ({ accessToken: "console-only" }));
const mockCloud = jest.fn();
let mockMac = true;
const mockConnect = jest.fn();
let mockUpdate: (view: {state: string; connecting?: boolean; error?: string}) => void;
const mockConnection = {
  get: jest.fn(async () => ({ state: "connected" })),
  onChange: (fn: typeof mockUpdate) => { mockUpdate = fn; return () => {}; },
  connect: mockConnect,
};
let mockUnavailable = false;
jest.mock("@context/desktop-bridge", () => ({
  ...jest.requireActual<typeof import("@context/desktop-bridge")>("@context/desktop-bridge"),
  getDesktopBridge: () => mockMac ? {
    shell: { app: "context-desktop", platform: "macos" }, hostLocalWorkspace: mockHost, connection: mockConnection,
  } : null,
}));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
jest.mock("../features/console/placeholderData", () => ({ MCP_ENDPOINT: "https://example.org/mcp" }));
jest.mock("convex/react", () => ({ useConvex: () => ({}) }));
jest.mock("../features/onboarding/useManagedOffer", () => ({
  useManagedOffer: () => mockUnavailable ? { status: null, answered: true } : ({ status: {}, ours: { onChoose: mockCloud } }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const saved = globalThis.fetch;
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
function render(owner = true, local = false) {
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(local ? createElement(LocalHostingRow, { workspaceId: "existing" }) : createElement(WorkspaceHosting, { workspaceId: "existing", contextName: "@studio", owner })));
  return container.querySelector<HTMLElement>('[data-testid="host-on-mac"]');
}
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = saved;
  mockMac = true;
  mockUnavailable = false;
  jest.clearAllMocks();
});

test("the owner pairs the existing ID once without starting cloud provisioning", async () => {
  const request = jest.fn(async (_url: unknown, _init?: RequestInit) =>
    ({ ok: true, json: async () => ({ workspaceId: "existing" }) }) as Response);
  globalThis.fetch = request;
  render();
  await act(async () => container.querySelector<HTMLElement>('[data-testid="workspace-location-mac"]')!.click());
  expect(container.textContent).toContain("Works offline. Other devices reach it while this computer is awake.");
  const button = container.querySelector<HTMLElement>('[data-testid="workspace-location-continue"]')!;
  expect(container.textContent).toContain("Context Cloud");
  expect(container.textContent).not.toMatch(/bucket|S3/i);
  await act(async () => { button.click(); button.click(); });
  expect(mockMint).toHaveBeenCalledWith({ workspaceId: "existing" });
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0]!;
  expect(url).toBe("https://example.org/device-workspace/approve");
  const body = JSON.parse(String(init?.body));
  expect(body).toEqual({ workspaceId: "existing", approval: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(mockHost).toHaveBeenCalledWith("existing", body.approval);
  expect(mockCloud).not.toHaveBeenCalled();
});

test("a mismatched approval never reaches the native host", async () => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ workspaceId: "other" }) }) as Response;
  const button = render(true, true)!;
  await act(async () => button.click());
  expect(mockHost).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Try again");
  expect(container.textContent).not.toContain("Context Cloud");
});

test.each([[false, true], [true, false]])("owner %s and computer %s cannot pair alone", (owner, mac) => {
  mockMac = mac;
  expect(render(owner)).toBeNull();
  expect(container.querySelector('[data-testid="workspace-location-mac"]')).toBeNull();
  expect(mockMint).not.toHaveBeenCalled();
});

test("a failed cloud availability check still lets the owner choose this computer", async () => {
  mockUnavailable = true;
  render();
  expect(container.textContent).toContain("Couldn’t check Context Cloud");
  await act(async () => container.querySelector<HTMLElement>('[data-testid="workspace-location-mac"]')!.click());
  expect(container.textContent).toContain("Start on this computer");
  expect(container.textContent).toContain("Works offline. Other devices reach it while this computer is awake.");
  expect(mockCloud).not.toHaveBeenCalled();
});

test.each<[number, string]>([
  [403, "The primary owner must set up this computer."],
  [409, "Only an empty workspace"],
  [500, "Couldn’t set this computer up"],
])("hosting failure %i shows only safe copy", async (status, copy) => {
  globalThis.fetch = async () => ({ ok: false, status, statusText: "private detail" }) as Response;
  render();
  await act(async () => container.querySelector<HTMLElement>('[data-testid="workspace-location-mac"]')!.click());
  const button = container.querySelector<HTMLElement>('[data-testid="workspace-location-continue"]')!;
  await act(async () => button.click());
  expect(container.textContent).toContain(copy);
  expect(container.textContent).not.toContain("private detail");
  expect(mockHost).not.toHaveBeenCalled();
});

test("a disconnected computer needs a separate click to connect and confirmation before pairing", async () => {
  mockConnection.get.mockResolvedValueOnce({ state: "disconnected" });
  render();
  await act(async () => container.querySelector<HTMLElement>('[data-testid="workspace-location-mac"]')!.click());
  const button = container.querySelector<HTMLElement>('[data-testid="workspace-location-continue"]')!;
  expect(button.textContent).toContain("Connect this computer");
  expect(mockConnect).not.toHaveBeenCalled();
  await act(async () => button.click());
  expect(mockConnect).toHaveBeenCalledTimes(1);
  act(() => mockUpdate({ state: "disconnected", connecting: true }));
  expect(button.textContent).toContain("Connecting");
  act(() => mockUpdate({ state: "disconnected", error: "private detail" }));
  expect(container.textContent).toContain("Couldn’t connect");
  expect(container.textContent).not.toContain("private detail");
  act(() => mockUpdate({ state: "connected" }));
  expect(button.textContent).toContain("Start on this computer");
  expect(mockMint).not.toHaveBeenCalled();
  expect(mockHost).not.toHaveBeenCalled();
});

test("a computer failure after approval is distinguishable from a gateway refusal", async () => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ workspaceId: "existing" }) }) as Response;
  mockHost.mockRejectedValueOnce(new Error("private detail"));
  render();
  await act(async () => container.querySelector<HTMLElement>('[data-testid="workspace-location-mac"]')!.click());
  await act(async () => container.querySelector<HTMLElement>('[data-testid="workspace-location-continue"]')!.click());
  expect(container.textContent).toContain("Keep Context in front");
  expect(container.textContent).toContain("reconnect this computer");
  expect(container.textContent).not.toContain("Workspaces on This computer");
  expect(container.textContent).not.toContain("private detail");
});
