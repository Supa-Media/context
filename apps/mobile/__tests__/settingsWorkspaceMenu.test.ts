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

const LONG = "harbor-refit-volunteers";
function Home() {
  const demo = useDemoConsoleData();
  const guest = (id: string, role: "editor" | "member") => ({ id, slug: id, displayName: id, role, kind: "personal" as const, status: "ok" as const });
  const data = { ...demo, contexts: [...demo.contexts, guest(LONG, "editor"), guest(`${LONG}-2`, "member")] };
  return createElement(SettingsHome, { data, sections: SETTINGS_SECTIONS, onSelect: () => {} });
}
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function openHome() {
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  act(() => root.render(createElement(Home)));
  undo = () => {
    act(() => root.unmount());
    page.remove();
  };
  return page;
}

test("Switch opens a named menu outside the page's own rows, and a press outside closes it", () => {
  const page = openHome();
  expect(byId("settings-workspace-menu")).toBeNull();
  act(() => byId("settings-workspace-switcher")!.click());
  const menu = byId("settings-workspace-menu")!;
  expect([menu.getAttribute("role"), menu.getAttribute("aria-label")]).toEqual(["menu", "Workspace"]);
  expect(page.contains(menu)).toBe(false);
  act(() => byId("settings-workspace-menu-scrim")!.click());
  expect(byId("settings-workspace-menu")).toBeNull();
});

test.each([
  [LONG, "Someone else's · Can edit"],
  [`${LONG}-2`, "Someone else's · Can view"],
])("a long name, %s, never takes room from the role under it", (slug, role) => {
  openHome();
  act(() => byId("settings-workspace-switcher")!.click());
  const row = byId(`settings-context-${slug}`)!;
  const words = (text: string) => Array.from(row.querySelectorAll<HTMLElement>("*")).find((node) => node.children.length === 0 && node.textContent === text)!;
  const line = words(role);
  // On a line of its own under the name, and free to wrap: only the name may end in "…".
  expect(getComputedStyle(line.parentElement!).flexDirection).toBe("column");
  expect(line.parentElement!.contains(words(`@${slug}`))).toBe(true);
  expect(getComputedStyle(line).whiteSpace).not.toBe("nowrap");
  expect(getComputedStyle(line).textOverflow).not.toBe("ellipsis");
});
