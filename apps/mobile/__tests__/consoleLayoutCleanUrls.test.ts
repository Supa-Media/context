/**
 * @jest-environment jsdom
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ConsoleRoute } from "../features/console/nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Regression guard for SUPA-261:
 * Clicking a folder under Clean URLs navigates to `/console/<workspace>/<folder>`
 * (without `@`). `ConsoleLayout` must pass `{ cleanUrls }` to `routeForPath`;
 * without it, `routeForPath` falls back to `LANDING_ROUTE`, setting `browsing = false`
 * in `ConsoleFrame` and removing the left file tree (`explorer-tree`) and top-bar
 * toggle (`frame-toggle-explorer`).
 */

let mockPathname = "/console/@nora";
let mockCleanUrls = true;
let capturedRoute: ConsoleRoute | null = null;

jest.mock("expo-router", () => ({
  Slot: () => null,
  useRouter: () => ({ replace: () => {}, push: () => {}, setParams: () => {} }),
  usePathname: () => mockPathname,
}));

jest.mock("../features/urls/cleanUrls", () => ({
  useCleanUrls: () => mockCleanUrls,
}));

jest.mock("../features/console/useLiveConsoleData", () => ({
  useLiveConsoleData: () => ({
    demo: false,
    viewer: { name: "@fixture-person-1", initial: "N" },
    contexts: [
      { id: "w1", slug: "nora", displayName: "Nora", role: "owner", kind: "personal", status: "ok" },
    ],
    selectedContextId: "w1",
    selectContext: () => {},
    files: { canEdit: true, listings: {} },
    loading: false,
    failure: null,
  }),
}));

jest.mock("../features/console/layout/routeCommands", () => ({
  useConsoleParams: () => ({
    quickParams: {},
    openSettingsSection: null,
    openSettingsHome: false,
    changeUsername: false,
    checkoutReturn: null,
    connectAgent: null,
    mapOpen: false,
    trashOpen: false,
    meetingsOpen: null,
    vaultOpen: false,
    mailOpen: false,
    orgOpen: false,
    texOpen: false,
  }),
  useContextRouteResolution: ({ pathname }: { pathname: string }) => pathname,
  useQuickNoteAction: () => {},
}));

jest.mock("../features/console/ConsoleFrame", () => ({
  ConsoleFrame: ({ route }: { route: ConsoleRoute }) => {
    capturedRoute = route;
    return null;
  },
}));

jest.mock("../features/console/AccountBlock", () => ({
  Avatar: () => null,
}));

const ConsoleLayout = (
  require("../app/(app)/(workspace)/_layout") as { default: () => unknown }
).default;

function renderLayout(pathname: string, cleanUrls: boolean): ConsoleRoute | null {
  mockPathname = pathname;
  mockCleanUrls = cleanUrls;
  capturedRoute = null;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(ConsoleLayout as never));
  });
  act(() => {
    root.unmount();
  });
  container.remove();
  return capturedRoute;
}

describe("ConsoleLayout — Clean URLs folder navigation (SUPA-261)", () => {
  test.each([
    "/console/nora",
    "/console/nora/inbox",
    "/console/nora/bots",
    "/console/nora/projects",
    "/console/nora/areas",
    "/console/nora/projects/plan/about.md",
  ])("resolves %s to browse route when Clean URLs is on so sidebar stays mounted", (pathname) => {
    expect(renderLayout(pathname, true)).toEqual({
      kind: "context",
      slug: "nora",
      view: "browse",
    });
  });

  test("resolves legacy /console/@nora when Clean URLs is off or on", () => {
    expect(renderLayout("/console/@nora", false)).toEqual({
      kind: "context",
      slug: "nora",
      view: "browse",
    });
    expect(renderLayout("/console/@nora", true)).toEqual({
      kind: "context",
      slug: "nora",
      view: "browse",
    });
  });

  test("preserves app-level sections under Clean URLs", () => {
    expect(renderLayout("/console/map", true)).toEqual({ kind: "app", section: "map" });
    expect(renderLayout("/console/search", true)).toEqual({ kind: "app", section: "search" });
    expect(renderLayout("/console/connections", true)).toEqual({ kind: "app", section: "connections" });
    expect(renderLayout("/console/shared", true)).toEqual({ kind: "app", section: "shared" });
  });
});
