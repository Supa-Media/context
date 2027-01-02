/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useDemoConsoleData } from "../features/console/useDemoConsoleData";
import { SettingsOverlay } from "../features/console/settings/SettingsOverlay";

jest.mock("convex/react", () => ({
  useAction: () => jest.fn(),
  useMutation: () => jest.fn(),
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useConvex: () => undefined,
  useQuery: () => undefined,
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cases: ["shared" | "personal", string, boolean, boolean, boolean?][] = [
  ["shared", "member", false, true],
  ["shared", "owner", false, false, true],
  ["shared", "visitor", false, false],
  ["personal", "owner", false, false],
  ["shared", "member", true, false],
];

test.each(cases)("Organization entry for a %s %s (demo %s) is shown: %s", (kind, role, demo, visible, turnedOff = false) => {
  const context = { id: "workspace", slug: "another-workspace", displayName: "Team", kind, role, status: "ok" } as const;
  const switched = { state: "ready", settingsError: null, plugins: [{ id: "context-app-organization", enabled: false }] };
  function Entry() {
    const data = useDemoConsoleData();
    return createElement(SettingsOverlay, {
      data: { ...data, demo, selectedContextId: context.id, contexts: [context], ...(turnedOff ? { contextPlugins: switched as never } : {}) },
      section: "workspace",
      startOnList: true,
      onSelect: () => {},
      onDismiss: () => {},
    });
  }
  const root = createRoot(document.createElement("div"));
  try {
    act(() => root.render(createElement(Entry)));
    expect(document.querySelector('[data-testid="settings-section-organization"]') !== null).toBe(visible);
  } finally {
    act(() => root.unmount());
  }
});
