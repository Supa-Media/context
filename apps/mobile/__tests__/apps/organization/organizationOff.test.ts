/**
 * @jest-environment jsdom
 *
 * Organization turned off in Settings › Apps (`features/console/plugins/organizationOn.ts`): its button, page, folder and
 * settings go, and the folder is ordinary files. On until the switches are read.
 *
 * Sabotage, confirmed: the frame, the folder, and the settings page each not asking the switch fails its test here.
 */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { mockConsoleState, mountConsole } from "../../consoleChrome/fixtures";
import { organizationFolderContext } from "../../../features/console/files/organizationFolderContext";
import { useLeaveOffPage } from "../../../features/console/plugins/mailOn";
import { organizationOnIn } from "../../../features/console/plugins/organizationOn";
import { appViews } from "../../../features/console/plugins/appViews";

const switched = (enabled: boolean) => ({
  state: "ready" as const, settingsError: null, canManage: true, actions: { setEnabled: () => {} },
  plugins: [{ id: "context-app-organization", name: "Organization", enabled, defaultEnabled: true, tools: [], surfaces: [], offMeans: "" }],
});

beforeEach(() => void (mockConsoleState.contextPlugins = switched(true)));

test("it is on until the switches are read, and where they can't be", () => {
  expect([undefined, { state: "loading" }, { state: "failed", reason: "offline" }, switched(true), switched(false)].map((view) => organizationOnIn(view as never))).toEqual([true, true, true, true, false]);
});

test("the Apps page has a row for it, which says what stops and what stays", () => {
  const row = appViews.settings.find(({ id }) => id === "context-app-organization" || id === "app-organization")!;
  expect(row.defaultEnabled).toBe(true);
  expect(row.offMeans).toMatch(/Nothing is deleted/);
});

test("its button goes when it is turned off, and comes back", () => {
  const button = "aside-strip-org";
  const shown = mountConsole();
  expect(shown.find(button)).not.toBeNull();
  mockConsoleState.contextPlugins = switched(false);
  shown.again();
  expect(shown.find(button)).toBeNull();
  mockConsoleState.contextPlugins = switched(true);
  shown.again();
  expect(shown.find(button)).not.toBeNull();
});

test("an old link to its page leaves for the workspace's own address, once, and only when it is off", () => {
  const leave = jest.fn();
  const Page = ({ asked, view }: { asked: boolean; view: unknown }) => (useLeaveOffPage({ mail: false, organization: asked }, view as never, leave), null);
  const root = createRoot(document.createElement("div"));
  const at = (asked: boolean, view: unknown) => (act(() => root.render(createElement(Page, { asked, view }))), leave.mock.calls.length);
  expect([at(true, { state: "loading" }), at(true, switched(true)), at(false, switched(false)), at(true, switched(false)), at(true, switched(false))]).toEqual([0, 0, 0, 1, 1]);
  act(() => root.unmount());
});

test("its folder is an ordinary one while it is off", () => {
  const folder = { path: "organization", name: "organization", kind: "folder", visibility: "team", inherited: "team", exception: false, readOnly: false } as const;
  const context = { id: "team-id", slug: "team", displayName: "Team", kind: "shared", role: "member", status: "ok" } as const;
  const data = { contexts: [context], selectedContextId: context.id, demo: false, files: { contextId: context.id, listings: { "": { path: "", entries: [folder], folderDefault: "team", manifestUsable: true, truncated: false } } } };
  const opened = (enabled: boolean) => organizationFolderContext({ ...data, contextPlugins: switched(enabled) } as never, folder as never);
  expect(opened(true)).toBe(context);
  expect(opened(false)).toBeUndefined();
});
