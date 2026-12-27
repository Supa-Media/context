/** @jest-environment jsdom */
/**
 * A tapped alert opens its thread in the console already there, not in a second one over it (SUPA-490). Each console runs
 * its own sender of waiting mail, so two on a phone, which has no `navigator.locks`, sent a message twice.
 *
 * The real `AlertScreen` in Expo Router's own navigators, in the shape of `app/`, with empty screens.
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";

jest.unmock("expo-router");
jest.mock("../features/notifications/alerts/useAskPhones", () => {
  const ask = async () => ({ status: 200, body: { opens: { slug: "team", noteId: "n1", thread: "n1:t_1", kind: "mail", path: "inbox/mail/direct/a.md" } } });
  return { useAskPhones: () => ask };
});
jest.mock("../features/flow/FlowEnd", () => ({ FlowEnd: () => null, FlowWait: () => null }));
jest.mock("../features/auth/redirect", () => ({ CONSOLE_ROUTE: "/console" }));

// What the native build gives Expo Router and jsdom does not.
(globalThis as { __DEV__?: boolean }).__DEV__ = false;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { router, Slot, Stack } = require("expo-router");
const { ExpoRoot } = require("expo-router/build/ExpoRoot");
const { getMockContext } = require("expo-router/build/testing-library/mock-config");
const { store } = require("expo-router/build/global-state/router-store");
const { AlertScreen } = require("../features/notifications/alerts/AlertScreen");

const ALERT = "/alert/0123456789abcdef0123456789abcdef";
const screens = getMockContext({
  _layout: () => h(Slot),
  "(app)/_layout": () => h(Stack),
  "(app)/(workspace)/_layout": () => h(Slot),
  "(app)/(workspace)/console/index": () => null,
  "(app)/(workspace)/mail/[slug]/[...note]": () => null,
  "(app)/alert/[id]": () => h(AlertScreen, { id: ALERT.split("/")[2] }),
});

let root: Root;
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));
const open = async (location: string) => {
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(h(ExpoRoot, { context: screens, location })));
  await settle();
};
/** The screens stacked under `(app)`, by name. */
const stacked = (): string[] => store.state.routes[0].state.routes[0].state.routes.map((route: { name: string }) => route.name);
afterEach(() => act(() => root.unmount()));

test("tapped over the console, the thread opens in that console and no second one is stacked", async () => {
  await open("/console");
  await act(async () => router.push(ALERT));
  await settle();
  await settle();
  expect(store.getRouteInfo().pathname).toContain("/mail/");
  expect(store.getRouteInfo().params.thread).toBe("t_1");
  expect(stacked()).toEqual(["(workspace)"]);
});

test("an app started by the tap has one console too", async () => {
  await open(ALERT);
  await settle();
  expect(store.getRouteInfo().params.thread).toBe("t_1");
  expect(stacked()).toEqual(["(workspace)"]);
});
