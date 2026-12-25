/**
 * @jest-environment jsdom
 */

/** Switch in Settings opens the workspaces in a menu over the page, not in a box inside it (SUPA-337). */
import { afterEach, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({ useConvex: () => undefined, useQuery: () => undefined }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SettingsHome } from "../features/console/settings/home/SettingsHome";
import { SETTINGS_SECTIONS } from "../features/console/settings/sections";
import { useDemoConsoleData } from "../features/console/useDemoConsoleData";

let undo = () => {};
afterEach(() => undo());

function Home() {
  return createElement(SettingsHome, { data: useDemoConsoleData(), sections: SETTINGS_SECTIONS, onSelect: () => {} });
}
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

test("Switch opens a named menu outside the page's own rows, and a press outside closes it", () => {
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  act(() => root.render(createElement(Home)));
  undo = () => {
    act(() => root.unmount());
    page.remove();
  };
  expect(byId("settings-workspace-menu")).toBeNull();
  act(() => byId("settings-workspace-switcher")!.click());
  const menu = byId("settings-workspace-menu")!;
  expect([menu.getAttribute("role"), menu.getAttribute("aria-label")]).toEqual(["menu", "Workspace"]);
  expect(page.contains(menu)).toBe(false);
  act(() => byId("settings-workspace-menu-scrim")!.click());
  expect(byId("settings-workspace-menu")).toBeNull();
});
