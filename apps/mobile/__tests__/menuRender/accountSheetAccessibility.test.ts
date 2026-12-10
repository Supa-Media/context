/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";

/*
  The phone's account menu is the shared `Menu` opened from the account button
  since UI guide 3-components ("Menu"; the bottom sheet is gone). The iOS
  grouping fix of 2026-10-28 (`native-app-shell.md`) has to hold for it too:
  that defect was reported on exactly this menu, where VoiceOver saw only
  "Close menu". Same harness as `nativeAccessibility.test.ts`: iOS treats a
  Pressable as one element unless `accessible={false}`, which RNW does not
  model, so the harness marks it.

  SABOTAGE: drop `accessible={false}` from the place buttons in `SwitcherMenu`'s
  header and every row below fails.
*/
jest.mock("react-native", () => {
  const actual = jest.requireActual("react-native-web") as typeof import("react-native");
  const React = require("react") as typeof import("react");
  return {
    ...actual,
    Pressable: React.forwardRef((props: Record<string, unknown>, ref: unknown) =>
      React.createElement(actual.Pressable, {
        ...props,
        ref,
        dataSet: {
          ...(props.dataSet as Record<string, string> | undefined),
          nativeAccessibilityGroup: String(props.accessible !== false),
        },
      } as never),
    ),
  };
});

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "../../features/design/theme";
import { SwitcherMenu } from "../../features/console/SwitcherMenu";
import type { ConsoleData, ConsoleContext } from "../../features/console/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const live: (() => void)[] = [];
afterEach(() => {
  while (live.length > 0) live.pop()!();
});

const nora = { id: "id-nora", slug: "nora", displayName: "nora", role: "owner", kind: "personal", status: "ok" } as unknown as ConsoleContext;
const data = {
  loading: false,
  viewer: { name: "@nora", initial: "N" },
  contexts: [nora],
  selectedContextId: "id-nora",
} as unknown as ConsoleData;

test("every place button, workspace and row in the phone menu stays a separate accessibility target, and dispatches", () => {
  const selected: string[] = [];
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  live.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(
      createElement(ThemeProvider, {
        scheme: "dark",
        children: createElement(SwitcherMenu, {
          data,
          label: "@nora",
          trigger: "phone",
          phoneNamed: true,
          onOpenContext: (slug: string) => selected.push(`ctx:${slug}`),
          onOpenSettings: () => selected.push("settings"),
          onOpenMeetings: () => selected.push("meetings"),
          onSignOut: () => selected.push("signout"),
          onOpenApp: () => selected.push("app"),
        }),
      }),
    );
  });
  act(() => {
    document.body.querySelector<HTMLElement>('[data-testid="account-menu"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const ids = ["switcher-settings", "switcher-meetings", "switcher-context-nora", "switcher-sign-out"];
  for (const id of ids) {
    const node = document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    expect(node).not.toBeNull();
    expect(node!.parentElement?.closest('[data-native-accessibility-group="true"]')).toBeNull();
  }
  act(() => {
    document.body
      .querySelector<HTMLElement>('[data-testid="switcher-settings"]')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(selected).toEqual(["settings"]);
  expect(document.body.querySelector('[data-testid="menu-root"]')).toBeNull();
});
