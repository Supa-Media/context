/**
 * @jest-environment jsdom
 */
/** The two facts a web page load sends: a source, read before anything replaces the address, and the first real touch. */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { trackEvent } from "../features/observability/client";
import { Observability } from "../features/observability/Observability";
import { onFirstTouch, visitSource } from "../features/observability/visit";
import { cleanPostHogProperties, postHogWebOptions } from "../features/observability/runtime.web";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native", () => ({
  Platform: { OS: "web" },
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock("../features/observability/client", () => ({
  initObservability: jest.fn(), trackActive: jest.fn(), trackScreen: jest.fn(), trackEvent: jest.fn(),
}));
jest.mock("expo-router", () => ({ usePathname: () => "/" }));

/** A script cannot make a trusted event, here or in a browser, so the listener is handed one. */
function send(name: string, trusted = true) {
  heard.get(name)?.({ type: name, isTrusted: trusted } as Event);
}
const heard = new Map<string, (event: Event) => void>();

describe("the first touch", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    heard.clear();
  });
  function listen() {
    jest.spyOn(window, "addEventListener").mockImplementation(((name: string, fn: (event: Event) => void) => void heard.set(name, fn)) as never);
    jest.spyOn(window, "removeEventListener").mockImplementation(((name: string) => void heard.delete(name)) as never);
    const report = jest.fn();
    return { report, stop: onFirstTouch(report) };
  }

  test.each(["pointerdown", "touchstart", "wheel", "keydown"])("%s reports once, and nothing after it does", (name) => {
    const { report } = listen();
    send(name);
    send(name);
    send("keydown");
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith();
  });

  test("a script's event is not a person, and neither is a page scrolling or a resting pointer", () => {
    const { report } = listen();
    send("pointerdown", false);
    send("scroll");
    send("pointermove");
    expect(report).not.toHaveBeenCalled();
    send("wheel");
    expect(report).toHaveBeenCalledTimes(1);
  });

  test("stopping takes every listener off", () => {
    const { report, stop } = listen();
    stop();
    expect(heard.size).toBe(0);
    expect(report).not.toHaveBeenCalled();
  });
});

test("a page load sends its source once, however often the app redraws, and nothing else about it", async () => {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Observability)));
  await act(async () => root.render(createElement(Observability)));
  expect((trackEvent as jest.Mock).mock.calls).toEqual([["visit_started", { source: "direct" }]]);
  await act(async () => root.unmount());
});

test("the source is a word from the list, and survives the last cleaning", () => {
  expect(visitSource()).toBe("direct");
  expect(cleanPostHogProperties({ source: "chatgpt" }, "phc_fixture", "visit_started").source).toBe("chatgpt");
});

test("known bots are sent as the SDK's own bot pageview", () => {
  const options = postHogWebOptions({ apiKey: "phc_fixture", host: "https://us.i.posthog.com", replaySampleRate: 0, pageOrigin: "https://tex.lc" });
  expect(options.__preview_capture_bot_pageviews).toBe(true);
  // Turning the filter off instead would let bots into every figure.
  expect(options).not.toHaveProperty("opt_out_useragent_filter");
});
