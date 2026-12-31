/**
 * @jest-environment jsdom
 *
 * Settings › Apps (Dev2, 2026-12-30). What it holds:
 *
 *  1. Turning an app off asks first, says what stays, and sends nothing until
 *     the answer. Turning it on, and the assistants' switches, act at once.
 *  2. Somebody who can't change anything reads On or Off and gets no control.
 *  3. One change at a time, and one that wasn't saved is said.
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AppsPanel } from "../features/console/settings/panels/AppsPanel";
import { settingsPreview } from "../features/console/settings/previews";
import { appsAndTools, contextCountLabel, type ContextPlugin, type ContextPluginsView } from "../features/console/plugins/contextPlugins";
import type { ConsoleData } from "../features/console/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Array<() => void> = [];
afterEach(() => {
  while (roots.length) roots.pop()?.();
});

const row = (id: string, name: string, over: Partial<ContextPlugin> = {}): ContextPlugin => ({
  id, name, description: `${name} in words`, version: "1.0.0", author: "Context", enabled: true, defaultEnabled: true,
  tools: [], surfaces: [], offMeans: `${name} shows as files. Its notes stay.`, ...over,
});
const LEDGER = row("context-app-ledger", "Ledger");
const LEDGER_TOOLS = row("context-ledger", "Ledger tools", { description: "Assistants can add entries" });
const FORMS = row("context-forms", "Markdown forms");
const MEETINGS = row("context-meetings", "Meetings", { enabled: false });
const ALL = [FORMS, MEETINGS, LEDGER, LEDGER_TOOLS];

const ready = (over: Partial<Extract<ContextPluginsView, { state: "ready" }>> = {}): ContextPluginsView => ({
  state: "ready", plugins: ALL, settingsError: null, canManage: true, actions: { setEnabled: () => {} }, ...over,
});

function page(view: ContextPluginsView) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() => root.render(createElement(AppsPanel, { view, workspace: "fixture" })));
  const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = (id: string) => act(() => at(id)!.click());
  return { host, at, press, text: () => host.textContent ?? "" };
}

function recorded() {
  const sent: Array<[string, boolean]> = [];
  return { sent, view: (over = {}) => ready({ actions: { setEnabled: (id, on) => sent.push([id, on]) }, ...over }) };
}

test("an app's assistants switch belongs to the app, and everything else is a tool", () => {
  expect(appsAndTools(ALL)).toEqual({ apps: [{ app: LEDGER, assistants: LEDGER_TOOLS }], tools: [FORMS, MEETINGS] });
  expect(appsAndTools([FORMS])).toEqual({ apps: [], tools: [FORMS] });
});

test("the count names only the halves that are there", () => {
  expect(contextCountLabel([FORMS, MEETINGS])).toBe("1 on, 1 off");
  expect(contextCountLabel([FORMS])).toBe("1 on");
  expect(contextCountLabel([MEETINGS])).toBe("1 off");
});

describe("an owner", () => {
  test("is asked before an app goes off, and told what stays", () => {
    const { sent, view } = recorded();
    const { at, press, text } = page(view());
    press("app-switch-context-app-ledger");
    expect(sent).toEqual([]);
    expect(at("app-switch-context-app-ledger")!.getAttribute("aria-checked")).toBe("true");
    expect(text()).toContain("Turn off Ledger for everyone in @fixture?Ledger shows as files. Its notes stay.");
    act(() => at("app-turn-off-no-context-app-ledger")!.focus());
    press("app-turn-off-no-context-app-ledger");
    expect(document.activeElement).toBe(at("app-switch-context-app-ledger"));
    expect(at("app-turn-off-context-app-ledger")).toBeNull();
    expect(sent).toEqual([]);
    press("app-switch-context-app-ledger");
    act(() => at("app-turn-off-yes-context-app-ledger")!.focus());
    press("app-turn-off-yes-context-app-ledger");
    expect(document.activeElement).toBe(at("app-switch-context-app-ledger"));
    expect(sent).toEqual([["context-app-ledger", false]]);
    expect(at("app-turn-off-context-app-ledger")).toBeNull();
  });

  test("turns an app on, and a tool either way, in one press", () => {
    const { sent, view } = recorded();
    const { at, press } = page(view({ plugins: [FORMS, MEETINGS, { ...LEDGER, enabled: false }] }));
    expect(at("app-open-context-app-ledger")).toBeNull();
    expect(at("app-row-context-app-ledger")!.textContent).toBe("LedgerOff. Ledger shows as files");
    press("app-switch-context-app-ledger");
    press("app-switch-context-forms");
    press("app-switch-context-meetings");
    expect(sent).toEqual([["context-app-ledger", true], ["context-forms", false], ["context-meetings", true]]);
  });

  test("opens an app's name for what assistants may do with it", () => {
    const { sent, view } = recorded();
    const { at, press, text } = page(view());
    expect(text()).not.toContain("Assistants can add entries");
    press("app-open-context-app-ledger");
    expect(text()).toContain("Assistants can add entries");
    press("app-switch-context-ledger");
    expect(sent).toEqual([["context-ledger", false]]);
    press("app-open-context-app-ledger");
    expect(at("app-switch-context-ledger")).toBeNull();
  });

  test("can't press a second switch while one is being saved", () => {
    const { host, at } = page(ready({ pending: "context-forms", actions: undefined }));
    const switches = [...host.querySelectorAll("[role='switch']")];
    expect(switches).toHaveLength(3);
    for (const each of switches) expect(each.getAttribute("aria-disabled")).toBe("true");
    expect(at("app-switch-context-forms")!.getAttribute("aria-label")).toBe("Markdown forms, saving…");
  });

  test("is told when a change wasn't saved, and when the settings can't be read", () => {
    const failed = page(ready({ changeError: { id: "context-forms", words: "Storage said no." } }));
    expect(failed.at("app-not-saved-context-forms")!.textContent).toBe("That change wasn't saved. Storage said no.");
    expect(failed.at("app-switch-row-context-forms")!.nextElementSibling).toBe(failed.at("app-not-saved-context-forms"));
    for (const id of ["context-app-ledger", "context-ledger"]) {
      const app = page(ready({ changeError: { id, words: "Storage said no." } }));
      // Said once, whether the app's row is closed, open or asking.
      for (const press of [null, "app-open-context-app-ledger", "app-switch-context-app-ledger"]) {
        if (press !== null) app.press(press);
        expect(app.host.querySelectorAll('[data-testid^="app-not-saved-"]')).toHaveLength(1);
        expect(app.at(`app-not-saved-${id}`)).not.toBeNull();
      }
    }
    expect(failed.at("app-switch-context-forms")).not.toBeNull();
    expect(page(ready({ settingsError: "not valid JSON" })).text()).toContain("(not valid JSON), so everything stays on for now.");
    expect(page({ state: "failed", reason: "storage: 403." }).text()).toContain("storage: 403. Nothing was changed.");
  });
});

test("somebody who can't change them reads On or Off, with no control", () => {
  const { host, at, press, text } = page(ready({ canManage: false, actions: undefined }));
  expect(host.querySelectorAll("[role='switch']")).toHaveLength(0);
  expect(text()).toContain("Owners can change these");
  expect(at("app-switch-row-context-meetings")!.textContent).toBe("MeetingsOff");
  press("app-open-context-app-ledger");
  expect(at("app-switch-row-context-ledger")!.textContent).toBe("Assistants can add entriesOn");
  const off = page(ready({ canManage: false, actions: undefined, plugins: [{ ...LEDGER, enabled: false }] }));
  expect(off.at("app-row-context-app-ledger")!.textContent).toBe("LedgerLedger in wordsOff");
});

test("the settings row names the apps that are on, and says nothing it doesn't know", () => {
  const line = (contextPlugins: ContextPluginsView) => settingsPreview("workspaceApps", { contextPlugins } as unknown as ConsoleData);
  expect(line(ready())).toBe("Ledger");
  expect(line(ready({ plugins: [FORMS, { ...LEDGER, enabled: false }] }))).toBe("None on");
  expect(line({ state: "loading" })).toBeNull();
  expect(line(ready({ settingsError: "not valid JSON" }))).toBeNull();
});
