/**
 * @jest-environment jsdom
 *
 * ON A PHONE'S APP THE SAME THINGS MOVE THE SAME WAY (UI guide, section 6).
 *
 * The native halves of `Reveal`, `Settle`, `PageSlide`, `ArrivingPage` and `PushedPage`, drawn as iOS: what makes room
 * takes the middle speed from where it was, and a page slides in when it has something to show.
 *
 * SABOTAGE, each applied and the named test seen to fail:
 *  1. `last.current` not drawn while it closes.         → "a row leaving keeps its words"
 *  2. `entering` drawn as `open`.                       → "a row arriving starts from nothing"
 *  3. `NativeSettle` drawing its contents as they are.  → "a block that grows"
 *  4. `whenDrawn` not asked in `PageSlide`.             → "a page slides in when it is drawn"
 *  5. `arrives` only on the web in `PushedPage`.        → "a pushed page comes from the right"
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

// A phone.
Object.defineProperty(document.documentElement, "clientWidth", { value: 390 });
window.innerWidth = 390;
// Before React Native and the components are read: both ask once.
// Its `Animated` jumps to the end of everything where it takes itself to be tested, which would leave nothing to see.
const Platform = require("react-native-web/dist/cjs/exports/Platform") as object;
Object.defineProperty(Platform, "isTesting", { value: false });
Object.defineProperty(Platform, "OS", { value: "ios" });
const { answered, Page, unanswered } = require("@context/sdk/page") as typeof import("@context/sdk/page");
const { Reveal } = require("../features/design/components/Reveal") as typeof import("../features/design/components/Reveal");
const { Settle } = require("../features/design/components/Settle") as typeof import("../features/design/components/Settle");
const { PageSlide } = require("../features/design/components/PageSlide") as typeof import("../features/design/components/PageSlide");
const { ArrivingPage } = require("../features/design/components/ArrivingPage") as typeof import("../features/design/components/ArrivingPage");
const { PushedPage } = require("../features/design/components/PushedPage") as typeof import("../features/design/components/PushedPage");

/** What the layout says each box's height is, told as React Native Web is: by its observer. */
let height = 0;
const observers = new Set<() => void>();
window.ResizeObserver = class {
  nodes = new Set<Element>();
  tell: () => void;
  constructor(hear: (entries: { target: Element }[]) => void) {
    this.tell = () => hear([...this.nodes].map((target) => ({ target })));
    observers.add(this.tell);
  }
  observe(node: Element) {
    this.nodes.add(node);
  }
  unobserve(node: Element) {
    this.nodes.delete(node);
  }
  disconnect() {}
} as unknown as typeof ResizeObserver;
Object.defineProperty(HTMLElement.prototype, "offsetHeight", { get: () => height });
Object.defineProperty(HTMLElement.prototype, "offsetWidth", { get: () => 300 });
HTMLElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height }) as DOMRect;

let root: Root;
let host: HTMLElement;
beforeEach(async () => {
  jest.useFakeTimers();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  // Whether motion is reduced is asked once for the app and answers a moment later; what moves starts after.
  await act(async () => root.render(createElement(Reveal, { open: true })));
  await act(async () => root.render(null));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});
const words = (text: string) => createElement("p", null, text);
const draw = (node: ReactNode) => act(() => root.render(node));
const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
const laidOut = async (is: number) => {
  height = is;
  await act(async () => {
    for (const tell of observers) tell();
    jest.advanceTimersByTime(0);
  });
};
const box = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
/** The box that is given a height: the thing itself, or the one in it. */
const given = (id: string) => (box(id)!.style.height === "" && id === "head" ? (box(id)!.firstElementChild as HTMLElement) : box(id)!);
const tall = (id: string) => parseFloat(given(id).style.height);
/** In the flow, iOS would lay it out no taller than its box. jsdom lays nothing out, so this is asked instead. */
const inside = (id: string) => getComputedStyle(given(id).firstElementChild!);
const aside = (id: string) => Number(/translateX\((-?[\d.]+)px\)/.exec(box(id)!.style.transform)?.[1] ?? 0);

test("a row arriving starts from nothing and eases to its own height", async () => {
  const row = (open: boolean) => createElement(Reveal, { open, testID: "row", children: open ? words("Words") : null });
  draw(row(false));
  expect(box("row")).toBeNull();
  draw(row(true));
  expect(tall("row")).toBe(0);
  expect(inside("row").position).toBe("absolute");
  await laidOut(40);
  wait(60);
  expect(tall("row")).toBeGreaterThan(0);
  expect(tall("row")).toBeLessThan(40);
  wait(300);
  // At rest it is a plain box, as tall as what is in it.
  expect(box("row")!.style.height).toBe("");
});

test("a row leaving keeps its words while its room closes", async () => {
  const row = (open: boolean) => createElement(Reveal, { open, testID: "row", children: open ? words("Words") : null });
  draw(row(true));
  await laidOut(40);
  draw(row(false));
  expect([tall("row"), box("row")!.textContent]).toEqual([40, "Words"]);
  wait(60);
  expect(tall("row")).toBeLessThan(40);
  wait(300);
  expect(box("row")).toBeNull();
});

test("a row opened again as it closes turns round where it is", async () => {
  const row = (open: boolean) => createElement(Reveal, { open, testID: "row", children: open ? words("Words") : null });
  draw(row(true));
  await laidOut(40);
  draw(row(false));
  wait(40);
  const at = tall("row");
  draw(row(true));
  expect(Math.abs(tall("row") - at)).toBeLessThan(6);
  wait(300);
  expect(box("row")!.style.height).toBe("");
});

test("a block that grows is its old height first, and eases to the new one", async () => {
  draw(createElement(Settle, { testID: "head", children: words("One") }));
  await laidOut(40);
  expect(tall("head")).toBe(40);
  expect(inside("head").position).toBe("absolute");
  await laidOut(90);
  expect(tall("head")).toBeLessThan(50);
  wait(300);
  expect(tall("head")).toBe(90);
});

test("a page slides in when it is drawn, not while it has nothing to show", () => {
  const page = (key: string, ready: boolean) =>
    createElement(PageSlide, {
      pageKey: key,
      directionOf: () => "forward" as const,
      testID: "slide",
      children: createElement(Page, { key, name: key, of: "a", words: "Opening", needs: { one: ready ? answered(key) : unanswered() }, children: ({ one }: { one: string }) => createElement("p", null, one) } as never),
    });
  draw(page("first", true));
  draw(page("next", false));
  wait(400);
  expect(aside("slide")).toBe(0);
  draw(page("next", true));
  expect(aside("slide")).toBeGreaterThan(50);
  wait(400);
  expect(aside("slide")).toBe(0);
});

test("a page that took more than a second is simply there", () => {
  const page = (key: string, ready: boolean) =>
    createElement(PageSlide, { pageKey: key, directionOf: () => "forward" as const, testID: "slide", children: createElement(Page, { key, name: key, of: "a", words: "Opening", needs: { one: ready ? answered(key) : unanswered() }, children: ({ one }: { one: string }) => createElement("p", null, one) } as never) });
  draw(page("first", true));
  draw(page("next", false));
  wait(1_100);
  draw(page("next", true));
  expect(aside("slide")).toBe(0);
});

test("a pushed page comes from the right, and one with Close rises a little", () => {
  draw(createElement(PushedPage, { name: "Chat", onBack: () => undefined, children: words("Chat") }));
  expect(aside("page-pushed")).toBeGreaterThan(50);
  draw(createElement(ArrivingPage, { children: words("Settings") }));
  expect(box("page-arriving")!.style.transform).toContain("translateY(12px)");
  wait(300);
  expect(box("page-arriving")!.style.transform).toContain("translateY(0px)");
});
