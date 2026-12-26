/**
 * @jest-environment jsdom
 */

/**
 * THE BACK SWIPE FOLLOWS THE FINGER (UI guide, section 6, Swipes).
 *
 * It used to watch the finger and move nothing until it lifted, and then jump
 * Home. Now the page is pulled off to the right with its own bar, Home is under
 * it, and it settles one way or the other when it is let go.
 *
 * SABOTAGE: putting `landed` out of use fails "Home is there already"; taking
 * the `false` out of `onHome` fails "a page that would not be left".
 */

import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaInsetsContext: jest.requireActual<typeof import("react")>("react").createContext(null),
}));

import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo, Animated } from "react-native";
import { DocumentSurface } from "../features/console/panes/browsePane/DocumentSurface";
import { entryAt } from "../features/console/files/tree";
import { AppFrame } from "../features/app/AppFrame";
import { Reveal } from "../features/design/components/Reveal";
import { ThemeProvider } from "../features/design/theme";
import { motion } from "../features/design/tokens/motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let slid: string[] = [];
/** Where the page was let settle to, and how long it took. */
let settles: { to: number; ms: number }[] = [];
const show = (element: ReactElement) =>
  act(async () => {
    root!.render(createElement(ThemeProvider, null, element));
  });
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const across = (node: HTMLElement | null) => /translateX\((-?[\d.]+)px\)/.exec(node?.style.transform ?? "")?.[1] ?? null;

/** A folder on the screen, or Home when `path` is null. */
const NOTES = { path: "projects", name: "projects", kind: "folder" } as unknown as NonNullable<ReturnType<typeof entryAt>>;
const padding = { viewport: { top: 0, bottom: 0 }, content: { top: 0, bottom: 0 } } as never;
const page = (open: boolean, onSwipeHome: () => boolean, barUnder = false) =>
  createElement(AppFrame, {
    accountSlot: createElement("i", null, open ? "Back" : "@ada"),
    homeBar: { accountSlot: createElement("i", null, "@ada"), bottomBar: createElement("i", null, "Search everything") },
    bottomBar: barUnder ? createElement("i", null, "Search projects") : undefined,
    paperBar: true,
    children: createElement(DocumentSurface, {
      selected: open ? NOTES : null,
      compact: true,
      commsRoute: null,
      padding,
      openDocument: createElement("p", null, open ? "Projects" : "Notes"),
      home: createElement("p", null, "Notes"),
      notices: null,
      onSwipeHome: open ? onSwipeHome : undefined,
    }),
  });

let clock = 0;
/** One finger: down at the edge, along, and up. Time passes between the moves, so a slow finger is not a flick. */
function finger(type: "touchstart" | "touchmove" | "touchend", x: number, ms = 200): void {
  clock += ms;
  const target = byId("edge-swipe-page")!;
  const touch = { identifier: 1, target, pageX: x, pageY: 300, clientX: x, clientY: 300, screenX: x, screenY: 300, force: 1, timestamp: clock };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { touches: type === "touchend" ? [] : [touch], targetTouches: type === "touchend" ? [] : [touch], changedTouches: [touch] });
  Object.defineProperty(event, "timeStamp", { value: clock });
  act(() => void target.dispatchEvent(event));
}
const settled = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));

// The app learns once whether the viewer allows motion. Here they do, and something on the page has already asked.
beforeAll(async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  root = createRoot(document.createElement("div"));
  await show(createElement(Reveal, { open: true }, null));
  await settled();
  act(() => root!.unmount());
});

beforeEach(() => {
  clock = 1_000;
  slid = [];
  settles = [];
  // There at once: how a page settles is the platform's, where it settles is ours.
  jest.spyOn(Animated, "timing").mockImplementation(((value: Animated.Value, how: { toValue: number; duration: number }) => ({
    start: (done?: (end: { finished: boolean }) => void) => {
      settles.push({ to: how.toValue, ms: how.duration });
      value.setValue(how.toValue);
      done?.({ finished: true });
    },
    stop: () => {},
    reset: () => {},
  })) as never);
  Object.defineProperty(document.documentElement, "clientWidth", { value: 390, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 800, configurable: true });
  window.dispatchEvent(new Event("resize"));
  // jsdom has neither, and this viewer allows motion.
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element) {
    slid.push(this.getAttribute("data-testid") ?? "");
    return { cancel: () => {} };
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root!.unmount());
  document.body.innerHTML = "";
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  delete (window as unknown as { matchMedia?: unknown }).matchMedia;
});

describe("a page pulled off by its left edge", () => {
  test("nothing is moved, and no second Home drawn, until it is pulled", async () => {
    await show(page(true, () => true));
    expect(byId("edge-swipe-under")).toBeNull();
    expect(byId("edge-swipe-page")!.style.transform).toBe("");
    expect(byId("app-top-bar")!.style.transform).toBe("");
  });

  test("it follows the finger with its bar, and Home is under it with its own", async () => {
    await show(page(true, () => true));
    finger("touchstart", 6);
    finger("touchmove", 26);
    finger("touchmove", 126);
    expect(across(byId("edge-swipe-page"))).toBe("100");
    expect(across(byId("app-top-bar"))).toBe("100");
    const under = byId("edge-swipe-under")!;
    expect(under.textContent).toContain("Notes");
    expect(under.textContent).toContain("@ada");
    expect(under.textContent).toContain("Search everything");
    expect(under.getAttribute("aria-hidden")).toBe("true");
    finger("touchmove", 86);
    expect(across(byId("edge-swipe-page"))).toBe("60");
  });

  test("a bar at the bottom of both pages stays where it is", async () => {
    await show(page(true, () => true, true));
    finger("touchstart", 6);
    finger("touchmove", 26);
    finger("touchmove", 126);
    expect(byId("edge-swipe-under")!.textContent).not.toContain("Search");
    expect(document.body.textContent).toContain("Search projects");
  });

  test("let go early it comes back, and everything is as it was", async () => {
    const home = jest.fn(() => true);
    await show(page(true, home));
    finger("touchstart", 6);
    finger("touchmove", 26);
    finger("touchmove", 126);
    finger("touchend", 126);
    await settled();
    expect(home).not.toHaveBeenCalled();
    expect(settles).toEqual([{ to: 0, ms: motion.layoutMs }]);
    expect(byId("edge-swipe-under")).toBeNull();
    expect(byId("edge-swipe-page")!.style.transform).toBe("");
  });

  test("let go past 40% it goes Home once, and Home is there already: it does not slide in as well", async () => {
    let open = true;
    const home = jest.fn(() => {
      open = false;
      return true;
    });
    await show(page(open, home));
    finger("touchstart", 6);
    finger("touchmove", 26);
    finger("touchmove", 226);
    finger("touchend", 226);
    await settled();
    expect(home).toHaveBeenCalledTimes(1);
    expect(settles).toEqual([{ to: 422, ms: motion.layoutMs }]);
    // Off the screen, over nothing, until the console has gone Home.
    expect(byId("edge-swipe-under")).not.toBeNull();
    await show(page(open, home));
    expect(byId("edge-swipe-under")).toBeNull();
    expect(byId("page-slide")!.textContent).toBe("Notes");
    expect(byId("edge-swipe-page")!.style.transform).toBe("");
    expect(byId("app-top-bar")!.style.transform).toBe("");
    expect(slid).toEqual([]);
  });

  test("a page that would not be left comes back, and the next page still slides", async () => {
    await show(page(true, () => false));
    finger("touchstart", 6);
    finger("touchmove", 26);
    finger("touchmove", 226);
    finger("touchend", 226);
    await settled();
    expect(settles.map((each) => each.to)).toEqual([422, 0]);
    expect(byId("edge-swipe-under")).toBeNull();
    expect(byId("edge-swipe-page")!.style.transform).toBe("");
    await show(page(false, () => true));
    expect(slid).toEqual(["page-slide"]);
  });

  test("a quick pull and then a still finger is not a flick", async () => {
    const home = jest.fn(() => true);
    let time = 5_000;
    jest.spyOn(Date, "now").mockImplementation(() => time);
    await show(page(true, home));
    finger("touchstart", 6);
    finger("touchmove", 26, 10);
    finger("touchmove", 106, 10);
    time += 900;
    finger("touchend", 106, 900);
    await settled();
    expect(home).not.toHaveBeenCalled();
  });

  test("Home itself is not pulled", async () => {
    await show(page(false, () => true));
    finger("touchstart", 6);
    finger("touchmove", 26);
    finger("touchmove", 126);
    expect(byId("edge-swipe-under")).toBeNull();
    expect(byId("edge-swipe-page")!.style.transform).toBe("");
  });
});
