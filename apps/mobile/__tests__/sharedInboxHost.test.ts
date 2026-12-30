/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { SharedEntryContext, SharedInboxHost, type SharedEntry } from "../features/console/shared/SharedInboxHost";
import { SharedPane } from "../features/console/shared/SharedPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockList = jest.fn(async () => ({ items: [] }));
const mockSeen = jest.fn(async () => undefined);
let mockSignal = 1;
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("convex/react", () => ({
  ...jest.requireActual<typeof import("convex/react")>("convex/react"),
  useAction: () => mockList,
  useMutation: () => mockSeen,
  useQueries: () => ({ workspaces: [{ kind: "personal", role: "owner", workspaceId: "mine" }], seenAt: null }),
}));
jest.mock("../features/flags/useFlag", () => ({
  ...jest.requireActual<typeof import("../features/flags/useFlag")>("../features/flags/useFlag"),
  useFlag: () => true,
}));
jest.mock("../features/access/useObjectAccess", () => ({
  useObjectAccess: () => ({ served: true, rows: [mockSignal] }),
}));

function Frame() {
  const [entry, onEntry] = useState<SharedEntry>({ unseen: 0 });
  return createElement(SharedEntryContext.Provider, { value: entry },
    createElement(SharedInboxHost, { onEntry }),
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
    expect(mockSeen).toHaveBeenCalledTimes(1);
    mockSignal++;
    await act(async () => root.render(createElement(Frame)));
    expect(mockList).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
  }
});
