/** @jest-environment jsdom */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { SharedEntryContext, SharedInboxHost, type SharedEntry } from "../features/console/shared/SharedInboxHost";
import { SharedPane } from "../features/console/shared/SharedPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockList = jest.fn(async () => ({ items: [] }));
const mockSeen = jest.fn(async () => undefined);
const mockEmpty: never[] = [];
let mockSignal = 1;
let mockFlag = true;
let mockWorkspace = "mine";
let mockMarker: null | number = 42;
const mockMark = jest.fn(async () => undefined);
const mockLegacyRead = jest.fn();
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("convex/react", () => ({
  ...jest.requireActual<typeof import("convex/react")>("convex/react"),
  useAction: () => mockList,
  useMutation: () => mockSeen,
  useQueries: (spec: Record<string, unknown>) => {
    if (spec.seenAt) mockLegacyRead();
    return { list: spec.list ? mockEmpty : undefined, workspaces: [{ kind: "personal", role: "owner", workspaceId: "mine" }], seenAt: spec.seenAt ? 12 : undefined };
  },
}));
jest.mock("../features/flags/useFlag", () => ({
  ...jest.requireActual<typeof import("../features/flags/useFlag")>("../features/flags/useFlag"),
  useFlag: () => mockFlag,
}));
jest.mock("../features/access/useObjectAccess", () => ({
  ...jest.requireActual<typeof import("../features/access/useObjectAccess")>("../features/access/useObjectAccess"),
  useObjectAccess: (_side: string, _id: string, topic: string) => topic === "shared_seen"
    ? { served: true, rows: { workspaceId: mockWorkspace, seenAt: mockMarker }, run: mockMark }
    : { served: true, rows: mockSignalRows() },
}));

/** The same array until the object answers again, as the real hook holds it. */
let mockHeld: unknown[] = [];
function mockSignalRows() {
  if (mockHeld[0] !== mockSignal) mockHeld = [mockSignal];
  return mockHeld;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockMarker = 42;
  mockFlag = true;
  mockWorkspace = "mine";
});

function Frame() {
  const [entry, onEntry] = useState<SharedEntry>({ unseen: 0 });
  return createElement(SharedEntryContext.Provider, { value: entry },
    createElement(SharedInboxHost, { onEntry }),
    createElement("span", null, "seen:", entry.seenAt),
    createElement(SharedPane, {
      note: null, grant: null, phone: false, me: null,
      onOpen: () => {}, onList: () => {}, onBack: () => {}, onGo: () => {},
    }),
  );
}

test("the page uses the sidebar's inbox, with one action per object change", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(Frame)));
    expect(mockList).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Nothing shared with you yet");
    expect(mockLegacyRead).not.toHaveBeenCalled();
    expect(mockSeen).not.toHaveBeenCalled();
    expect(mockMark).toHaveBeenCalledWith("mark_shared_seen", {});
    expect(container.textContent).toContain("seen:42");
    mockMarker = 43;
    await act(async () => root.render(createElement(Frame)));
    expect(container.textContent).toContain("seen:43");
    expect(mockMark).toHaveBeenCalledTimes(1);
    mockSignal++;
    await act(async () => root.render(createElement(Frame)));
    expect(mockList).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
  }
});

test("before the first object mark the previous timestamp survives, and the next visit writes to the object", async () => {
  mockMarker = null;
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(Frame)));
    expect(container.textContent).toContain("seen:12");
    expect(mockMark).toHaveBeenCalledTimes(1);
    expect(mockSeen).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

test("with the flag off the original query and mutation handle the marker", async () => {
  mockFlag = false;
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(Frame)));
    expect(container.textContent).toContain("seen:12");
    expect(mockMark).not.toHaveBeenCalled();
    expect(mockLegacyRead).toHaveBeenCalled();
    expect(mockSeen).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});

test("a marker for another workspace stays hidden and a missing object falls back after the wait", async () => {
  jest.useFakeTimers();
  mockWorkspace = "previous";
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(Frame)));
    expect(container.textContent).not.toContain("seen:42");
    expect(mockLegacyRead).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(2001); });
    expect(container.textContent).toContain("seen:12");
    expect(mockSeen).toHaveBeenCalledTimes(1);
    expect(mockMark).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    jest.useRealTimers();
  }
});

test("a refused marker write does not retry through Convex", async () => {
  mockMark.mockRejectedValueOnce(new Error("forbidden"));
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(createElement(Frame)));
    expect(mockMark).toHaveBeenCalledTimes(1);
    expect(mockSeen).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});
