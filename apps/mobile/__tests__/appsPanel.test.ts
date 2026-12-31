/**
 * @jest-environment jsdom
 *
 * Settings › Apps (Dev2, 2026-12-30). What it holds:
 *
 *  1. Turning an app off asks first, says what stays, and sends nothing until
 *     the answer. Turning it on, and the assistants' switches, act at once.
 *  2. Somebody who can't change anything reads On or Off and gets no control.
 *  3. One change at a time, and one that wasn't saved is said.
 *  4. What an app that is off still has on this device is named under it, and deleting it asks first.
 *  5. An app that stops routines says how many before it can be turned off.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppsPanel, AppsWaitingOverride } from "../features/console/settings/panels/AppsPanel";
import { AskStopsWith, stopsIn, stopsWords } from "../features/console/plugins/routineStops";
import type { WaitingOnDevice } from "../features/console/settings/panels/AppWaiting";
import type { AppsWaiting } from "../features/console/plugins/appsWaiting";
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

function page(view: ContextPluginsView, waiting: AppsWaiting = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() => root.render(createElement(AppsWaitingOverride.Provider, { value: waiting ?? null }, createElement(AppsPanel, { view, workspace: "fixture", forHere: () => true }))));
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

describe("something an app that is off still has on this device", () => {
  const line = (over: Partial<WaitingOnDevice> = {}): WaitingOnDevice => ({
    id: "kept", words: "2 entries aren't saved yet.", send: { label: "Send now", busy: "Sending…", failed: "It's still on this device.", run: async () => true }, copy: null,
    remove: { question: "Delete 2 entries?", means: "They leave this device for good.", run: async () => true }, ...over,
  });
  const off = (over = {}) => ready({ plugins: [{ ...LEDGER, enabled: false }, LEDGER_TOOLS], ...over });
  const with_ = (...lines: WaitingOnDevice[]): AppsWaiting => ({ [LEDGER.id]: () => lines });
  const focused = () => document.activeElement?.getAttribute("data-testid");
  const settle = () => act(async () => { await Promise.resolve(); });

  test("is said while the app is off, to a member too, and not while it is on or when nothing waits", () => {
    expect(page(off(), with_(line())).text()).toContain("2 entries aren't saved yet.");
    expect(page(off({ canManage: false, actions: null }), with_(line())).at("app-waiting-send-kept")).not.toBeNull();
    expect(page(ready(), with_(line())).text()).not.toContain("2 entries");
    expect(page(off(), with_()).at("app-waiting-kept")).toBeNull();
  });

  test("Delete asks first, says what goes, and Keep leaves it", async () => {
    let deleted = 0;
    const { press, at, text } = page(off(), with_(line({ remove: { ...line().remove!, run: async () => { deleted += 1; return true; } } })));
    press("app-waiting-delete-kept");
    expect(text()).toContain("Delete 2 entries?");
    expect(text()).toContain("They leave this device for good.");
    press("app-waiting-delete-no-kept");
    expect(at("app-waiting-send-kept")).not.toBeNull();
    expect(deleted).toBe(0);
    press("app-waiting-delete-kept");
    press("app-waiting-delete-yes-kept");
    await settle();
    expect(deleted).toBe(1);
  });

  test("the keyboard keeps its place through the question and a failure", async () => {
    const { press, at } = page(off(), with_(line({ send: { ...line().send!, run: async () => false } })));
    press("app-waiting-delete-kept");
    expect(focused()).toBe("app-waiting-delete-no-kept");
    press("app-waiting-delete-no-kept");
    expect(focused()).toBe("app-waiting-delete-kept");
    act(() => at("app-waiting-send-kept")!.focus());
    press("app-waiting-send-kept");
    await settle();
    expect(at("app-waiting-problem-kept")).not.toBeNull();
    expect(focused()).toBe("app-waiting-send-kept");
  });

  test.each([["an owner's", true], ["a member's", false]])("when the line goes, %s keyboard stays by the app, unless it moved on", async (_who, canManage) => {
    for (const moved of [false, true]) {
      let lines: WaitingOnDevice[] = [];
      let draw = () => {};
      lines = [line({ send: { ...line().send!, run: async () => { await Promise.resolve(); lines = []; draw(); return true; } } })];
      const { press, at, host } = page(off(canManage ? {} : { canManage: false, actions: undefined }), { [LEDGER.id]: () => {
        const [, again] = useState(0);
        draw = () => again((n) => n + 1);
        return lines;
      } });
      act(() => at("app-waiting-send-kept")!.focus());
      press("app-waiting-send-kept");
      const elsewhere = document.body.appendChild(document.createElement("button"));
      act(() => (moved ? elsewhere.focus() : (document.activeElement as HTMLElement).blur()));
      await settle();
      expect(at("app-waiting-kept")).toBeNull();
      if (moved) expect(document.activeElement).toBe(elsewhere);
      else if (canManage) expect(focused()).toBe(`app-switch-${LEDGER.id}`);
      else expect(document.activeElement).toBe(host.querySelector('[role="group"][aria-label="Ledger"]'));
      elsewhere.remove();
    }
  });

  test("sending that doesn't work says it is still here", async () => {
    const { press, at } = page(off(), with_(line({ send: { ...line().send!, run: async () => false } })));
    press("app-waiting-send-kept");
    await settle();
    expect(at("app-waiting-problem-kept")?.textContent).toContain("still on this device");
    expect(at("app-waiting-send-kept")).not.toBeNull();
  });

  test("what sending can't take is copied instead", async () => {
    const { press, at } = page(off(), with_(line({ send: null, copy: async () => true })));
    expect(at("app-waiting-send-kept")).toBeNull();
    press("app-waiting-copy-kept");
    await settle();
    expect(at("app-waiting-copy-kept")?.textContent).toBe("Copied");
  });
});

describe("an app whose routines stop with it", () => {
  const AREAS = row("context-app-areas", "Areas");
  function asking(ask: () => Promise<number | null>) {
    const { sent, view } = recorded();
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    roots.push(() => {
      act(() => root.unmount());
      host.remove();
    });
    const asked: string[] = [];
    const useAsk = () => (app: string) => (asked.push(app), ask());
    act(() => root.render(createElement(AskStopsWith.Provider, { value: useAsk }, createElement(AppsPanel, { view: view({ plugins: [AREAS, LEDGER] }), workspace: "fixture", forHere: () => true }))));
    const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const press = (id: string) => act(async () => at(id)!.click());
    return { sent, asked, at, press };
  }
  const YES = "app-turn-off-yes-context-app-areas";

  test("says how many before it can be turned off", async () => {
    let answer: (count: number) => void = () => {};
    const { sent, asked, at, press } = asking(() => new Promise((done) => (answer = done)));
    expect(asked).toEqual([]);
    await press("app-switch-context-app-areas");
    expect(asked).toEqual(["context-app-areas"]);
    expect(at("app-stops-context-app-areas")!.textContent).toBe("Counting its routines…");
    await press(YES);
    expect(sent).toEqual([]);
    await act(async () => answer(3));
    expect(at("app-stops-context-app-areas")!.textContent).toBe("3 routines stop.");
    await press(YES);
    expect(sent).toEqual([["context-app-areas", false]]);
  });

  test("a count that can't be had is said, and doesn't keep the app on", async () => {
    const { sent, at, press } = asking(() => Promise.reject(new Error("offline")));
    await press("app-switch-context-app-areas");
    expect(at("app-stops-context-app-areas")!.textContent).toBe(stopsWords(null));
    await press(YES);
    expect(sent).toEqual([["context-app-areas", false]]);
  });

  test("a count that never comes keeps nobody waiting", async () => {
    jest.useFakeTimers();
    try {
      const { at, press } = asking(() => new Promise(() => {}));
      await press("app-switch-context-app-areas");
      await act(async () => jest.advanceTimersByTime(8_000));
      expect(at("app-stops-context-app-areas")!.textContent).toBe(stopsWords(null));
    } finally {
      jest.useRealTimers();
    }
  });

  test("asked again, it is counted again", async () => {
    let count = 1;
    const { asked, at, press } = asking(async () => count);
    await press("app-switch-context-app-areas");
    expect(at("app-stops-context-app-areas")!.textContent).toBe("1 routine stops.");
    await press("app-turn-off-no-context-app-areas");
    count = 2;
    await press("app-switch-context-app-areas");
    expect(at("app-stops-context-app-areas")!.textContent).toBe("2 routines stop.");
    expect(asked).toHaveLength(2);
  });

  test("an app with none is not asked about", async () => {
    const { asked, at, press } = asking(async () => 9);
    await press("app-switch-context-app-ledger");
    expect(asked).toEqual([]);
    expect(at("app-turn-off-yes-context-app-ledger")!.getAttribute("aria-disabled")).not.toBe("true");
  });

  test("only a whole number in the gateway's answer counts", () => {
    expect(stopsIn({ known: true, routines: 2 })).toBe(2);
    for (const body of [null, "2", { known: false }, { routines: 2 }, { known: true }, { known: true, routines: "2" }, { known: true, routines: -1 }, { known: true, routines: 1.5 }]) expect(stopsIn(body)).toBeNull();
  });
});
