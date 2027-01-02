/**
 * @jest-environment jsdom
 *
 * Mail turned off in Settings › Apps (`features/console/plugins/mailOn.ts`): its button, page and dot go. On until the
 * switches are read. The phone's Mail tab is drawn from the same route, so it goes with the button.
 *
 * Sabotage, confirmed: the frame not asking the switch fails the test of the button.
 */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { mockConsoleState, mountConsole } from "../../consoleChrome/fixtures";
import { mailOnIn, pagesAsked, useLeaveOffPage } from "../../../features/console/plugins/mailOn";
import { appViews } from "../../../features/console/plugins/appViews";

const switched = (enabled: boolean) => ({
  state: "ready" as const, settingsError: null, canManage: true, actions: { setEnabled: () => {} },
  plugins: [{ id: "context-app-mail", name: "Mail", enabled, defaultEnabled: true, tools: [], surfaces: [], offMeans: "" }],
});

beforeEach(() => void (mockConsoleState.contextPlugins = switched(true)));

test("it is on until the switches are read, and where they can't be", () => {
  expect([undefined, { state: "loading" }, { state: "failed", reason: "offline" }, switched(true), switched(false)].map((view) => mailOnIn(view as never))).toEqual([true, true, true, true, false]);
});

test("the Apps page has a row for it, which says what stops and what stays", () => {
  const row = appViews.settings.find(({ id }) => id === "context-app-mail" || id === "app-mail")!;
  expect(row.defaultEnabled).toBe(true);
  expect(row.offMeans).toMatch(/page goes and no alerts are sent.*still arrive and are kept/);
});

test("its button goes when it is turned off, and comes back", () => {
  const button = "aside-strip-mail";
  const shown = mountConsole();
  expect(shown.find(button)).not.toBeNull();
  mockConsoleState.contextPlugins = switched(false);
  shown.again();
  expect(shown.find(button)).toBeNull();
  mockConsoleState.contextPlugins = switched(true);
  shown.again();
  expect(shown.find(button)).not.toBeNull();
});

test("the console leaves its page when it is off, and stays on it when it is on", () => {
  const before = mockConsoleState.replaced.length;
  mockConsoleState.query = { mail: "1" };
  const shown = mountConsole();
  expect(mockConsoleState.replaced.slice(before)).toEqual(["/mail/nora"]);
  mockConsoleState.contextPlugins = switched(false);
  shown.again();
  expect(mockConsoleState.replaced.slice(before + 1)).toEqual([expect.stringMatching(/^\/console\/@?nora/)]);
});

test("an old link to its page leaves for the workspace's own address, once, and only when it is off", () => {
  const leave = jest.fn();
  const Page = ({ asked, view }: { asked: boolean; view: unknown }) => (useLeaveOffPage({ mail: asked, organization: false }, view as never, leave), null);
  const root = createRoot(document.createElement("div"));
  const at = (asked: boolean, view: unknown) => (act(() => root.render(createElement(Page, { asked, view }))), leave.mock.calls.length);
  expect([at(true, { state: "loading" }), at(true, switched(true)), at(false, switched(false)), at(true, switched(false)), at(true, switched(false))]).toEqual([0, 0, 0, 1, 1]);
  act(() => root.unmount());
});

test("only the open workspace's own page is left, so an alert from another one opens, and never from under Settings", () => {
  const to = (slug: string) => ({ kind: "context", slug, view: "browse" }) as const;
  const both = { mail: false, organization: false };
  expect(pagesAsked(to("@Team"), "team", { mailAt: {} })).toEqual({ ...both, mail: true });
  expect(pagesAsked(to("team"), "team", { orgOpen: true, mailAt: null })).toEqual({ ...both, organization: true });
  expect(pagesAsked(to("other"), "team", { mailAt: {} })).toEqual(both);
  expect(pagesAsked(to("team"), undefined, { mailAt: {} })).toEqual(both);
  expect(pagesAsked(to("team"), "team", { mailAt: {}, openSettingsSection: "workspaceApps" })).toEqual(both);
  expect(pagesAsked(to("team"), "team", { mailAt: {}, openSettingsHome: true })).toEqual(both);
});
