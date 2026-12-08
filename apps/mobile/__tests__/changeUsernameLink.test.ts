/**
 * @jest-environment jsdom
 */
/**
 * A LINK THAT OPENS THE USERNAME CHANGE (Dev2, 2026-12-08: Tex texted "Settings → Profile → Username → Change", and
 * "why not give them a link where they can directly change it").
 *
 * `/console?settings=profile&change=username` carries its ask across the landing's redirect into the person's own
 * workspace, opens Profile, and opens the username row on its new-username box. The server still decides the change,
 * and nothing is saved until they press it.
 *
 * SABOTAGE, applied and reverted:
 *  - `useState(false)` back in `UsernameRows`: "opens on the new-username box" fails.
 *  - `withSettingsAsk` returning `href`: "carries settings and change across the landing" fails.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({
  useMutation: () => async () => ({ username: "x" }),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (_fn: unknown, args: unknown) => (args === "skip" ? undefined : { username: "maya", formerNames: [], changesLeft: 2 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { settingsFromQuery } from "../features/console/nav";
import { CHANGE_USERNAME_HREF, changeUsernameFromQuery, withSettingsAsk } from "../features/console/changeUsernameLink";
import { UsernameRows } from "../features/console/settings/panels/UsernameRows";

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

function mount(startEditing?: boolean): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => root.render(createElement(UsernameRows, { username: "maya", ...(startEditing === undefined ? {} : { startEditing }) })));
  return container;
}

describe("the change-username link", () => {
  test("names Profile and the username change", () => {
    const query = new URLSearchParams(CHANGE_USERNAME_HREF.split("?")[1]);
    expect(CHANGE_USERNAME_HREF.startsWith("/console?")).toBe(true);
    expect(settingsFromQuery(query.get("settings") ?? undefined)).toBe("profile");
    expect(changeUsernameFromQuery(query.get("change") ?? undefined)).toBe(true);
    expect(changeUsernameFromQuery("email")).toBe(false);
    expect(changeUsernameFromQuery(undefined)).toBe(false);
  });

  test("carries settings and change across the landing", () => {
    expect(withSettingsAsk("/console/@maya", "profile", "username")).toBe("/console/@maya?settings=profile&change=username");
    expect(withSettingsAsk("/console/@maya?note=a.md", "profile", undefined)).toBe("/console/@maya?note=a.md&settings=profile");
    expect(withSettingsAsk("/console/@maya", "not-a-section", "username")).toBe("/console/@maya");
    expect(withSettingsAsk("/console/@maya", undefined, "username")).toBe("/console/@maya");
    expect(withSettingsAsk("/console/@maya#x", "profile", "nope")).toBe("/console/@maya?settings=profile#x");
  });

  test("opens on the new-username box, and only when asked", () => {
    expect(mount(true).querySelector('[data-testid="username-input"]')).not.toBeNull();
    expect(mount(false).querySelector('[data-testid="username-input"]')).toBeNull();
    expect(mount().querySelector('[data-testid="username-change"]')).not.toBeNull();
  });
});
