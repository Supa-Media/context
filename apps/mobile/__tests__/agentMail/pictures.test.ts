/**
 * @jest-environment jsdom
 */

/**
 * A picture in a message opens full size over the page (Dev, 2026-12-25: "why the heck would someone just want them to
 * get bigger"), and the thread under it stays as it was. The viewer goes through every picture of the thread, zooms,
 * copies, downloads, and closes on Escape and the browser's Back.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `fitted` not held to 1 → "never past its own size";
 *  2. Escape not taken on the way down → "Escape closes the picture and not the thread";
 *  3. a press on the picture let through as one beside it → "a press on the picture itself";
 *  4. `held` dropped from the stage's `put`, or no `held` clamp → "held at its edges";
 *  5. `useBrowserBack` out of the viewer → "the browser's Back";
 *  6. the pictures kept by message and not by thread → "goes through every picture of the thread".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, Fragment } from "react";
import { Image } from "react-native";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { splitAttached } from "@context/shared/src/noteFiles.cjs";
import { Upload, type FilesPort } from "../../../../packages/mail/screens/app/data/attachments";
import type { MessageRow } from "../../../../packages/mail/screens/app/data/types";
import { useEscape } from "../../../../packages/mail/screens/app/data/useEscape";
import { AttachedFiles } from "../../../../packages/mail/screens/app/parts/AttachedFiles";
import { FilesContext, NoteContext } from "../../../../packages/mail/screens/app/parts/filesPort";
import { ThreadPictures } from "../../../../packages/mail/screens/app/parts/PictureShow";
import { Shelf } from "../../../../packages/mail/screens/app/parts/Shelf";
import { FITTED, fitted, held, on, pressScale, zoomed } from "../../../../packages/mail/screens/app/parts/zoom";
import { ThemeProvider } from "../../features/design/theme";

jest.mock("../../../../packages/mail/screens/app/parts/pictureOut", () => jest.requireActual("../../../../packages/mail/screens/app/parts/pictureOut.web"));

let root: Root;
let host: HTMLElement;
let made = 0;
/** A picture's name comes from its bytes, so no two tests share one. */
const leafOf = () => `upload-${(made += 1).toString(16).padStart(16, "0")}.png`;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));
const press = async (id: string, nth = 0) => {
  await act(async () => all(id)[nth]!.click());
  await settle();
};
const key = async (name: string) => {
  for (const type of ["keydown", "keyup"]) await act(async () => void document.body.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true })));
  await settle();
};
const ROOM = { width: 1000, height: 700 };
/** The browser says how much room there is; its middle is at 0, 0 here, as jsdom places everything there. */
const laidOut = () => act(async () => (find("agent-mail-picture-room") as unknown as { __reactLayoutHandler: (event: object) => void }).__reactLayoutHandler({ nativeEvent: { layout: ROOM } }));
/** A mouse: down, by way of each place, up. */
const mouse = async (...way: [number, number][]) => {
  const node = find("agent-mail-picture-room")!;
  const send = (type: string, [clientX, clientY]: [number, number], buttons: number) => act(async () => void node.dispatchEvent(Object.assign(new MouseEvent(type, { clientX, clientY, buttons, button: 0, bubbles: true, cancelable: true }), { pageX: clientX, pageY: clientY })));
  const down = new Event("pointerdown", { bubbles: true }) as Event & { pointerType: string };
  down.pointerType = "mouse";
  await act(async () => void node.dispatchEvent(down));
  await send("mousedown", way[0]!, 1);
  await settle();
  for (const at of way.slice(1)) await send("mousemove", at, 1);
  await send("mouseup", way[way.length - 1]!, 0);
  await new Promise((done) => setTimeout(done, 250));
  await settle();
};
const drawn = () => {
  const [, x, y, scale] = /translateX\(([-\d.]+)px\) translateY\(([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(find("agent-mail-picture-full")!.style.transform)!;
  return { x: Number(x), y: Number(y), scale: Number(scale) };
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
  await settle();
});

/** A thread of messages, each with the pictures named. */
async function show(messages: string[][] = [["Ramp.png"]], size: [number, number] | null = [2000, 1000], broken = 0) {
  jest.spyOn(Image, "getSize").mockImplementation(((_: string, done: (w: number, h: number) => void, failed: () => void) => (size === null ? failed() : done(...size))) as never);
  const page = { closed: 0, reads: [] as string[] };
  let fails = broken;
  const files: FilesPort = {
    store: async () => ({ ok: false, problem: "no" }),
    read: async (_note, leaf) => (page.reads.push(leaf), (fails -= 1) >= 0 ? null : new Blob(["x"], { type: "image/png" })),
  };
  const texts = messages.map((names) => names.map((name) => `![[${leafOf()}|${name}]]`).join("\n"));
  const rows = texts.map((text) => ({ text }) as MessageRow);
  const Page = () => (useEscape(() => ((page.closed += 1), true)), createElement(ThreadPictures, { rows, children: createElement(Fragment, null, ...texts.map((text, i) => createElement(AttachedFiles, { key: i, files: splitAttached(text).files }))) }));
  await draw(createElement(FilesContext.Provider, { value: files }, createElement(NoteContext.Provider, { value: "note" }, createElement(Page))));
  return page;
}
async function draw(what: React.ReactElement) {
  const metrics = { frame: { x: 0, y: 0, width: 1400, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  await act(async () => root.render(createElement(SafeAreaProvider, { initialMetrics: metrics } as never, createElement(ThemeProvider, null, what))));
  await settle();
}
const open = async (nth = 0) => {
  await press("agent-mail-picture", nth);
  await laidOut();
};

test("a press opens it over the page, and the one in the message stays as it was", async () => {
  await show();
  const was = find("agent-mail-picture")!.getAttribute("style");
  expect(find("agent-mail-picture")!.getAttribute("aria-label")).toBe("Ramp.png, open full size");
  await press("agent-mail-picture");
  expect(find("agent-mail-picture-view")!.textContent).toContain("Ramp.png");
  expect(host.contains(find("agent-mail-picture-view"))).toBe(false);
  expect(find("agent-mail-picture")!.getAttribute("style")).toBe(was);
  // One picture: nothing to step through.
  expect(find("agent-mail-picture-count")).toBeNull();
  expect(find("agent-mail-picture-after")).toBeNull();
  await press("agent-mail-picture-close");
  expect(find("agent-mail-picture-view")).toBeNull();
});

test("closing gives the keyboard back to the picture it was opened from", async () => {
  await show();
  await act(async () => find("agent-mail-picture")!.focus());
  await press("agent-mail-picture");
  await key("Escape");
  expect(document.activeElement).toBe(find("agent-mail-picture"));
});

test("a press beside it closes it, and a press on the picture itself makes it larger, then fits it again", async () => {
  await show();
  await open();
  await mouse([100, 50]);
  // 2000 wide drawn at 1000: its own size is twice that, with what was pressed kept in place.
  expect(drawn()).toEqual({ x: -100, y: -50, scale: 2 });
  await mouse([100, 50]);
  expect(drawn()).toEqual({ x: 0, y: 0, scale: 1 });
  await mouse([0, 320]);
  expect(find("agent-mail-picture-view")).toBeNull();
});

test("a larger one follows the hand and is held at its edges, and letting go does not press it", async () => {
  await show();
  await open();
  await mouse([0, 0]);
  await mouse([0, 0], [60, 40]);
  expect(drawn()).toEqual({ x: 60, y: 40, scale: 2 });
  await mouse([0, 0], [5000, 5000]);
  expect(drawn()).toEqual({ x: 500, y: 150, scale: 2 });
});

/** Fingers: where each is at the start, then at each step. */
const fingers = async (...way: [number, number][][]) => {
  const node = find("agent-mail-picture-room")!;
  const send = async (type: string, at: [number, number][]) => {
    const touches = at.map(([x, y], identifier) => ({ identifier, target: node, clientX: x, clientY: y, pageX: x, pageY: y, force: 1 }));
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches, targetTouches: touches, changedTouches: touches.length > 0 ? touches : [{ identifier: 0, target: node, clientX: 0, clientY: 0, pageX: 0, pageY: 0, force: 0 }] });
    await act(async () => void node.dispatchEvent(event));
  };
  const down = Object.assign(new Event("pointerdown", { bubbles: true }), { pointerType: "touch" });
  await act(async () => void node.dispatchEvent(down));
  await send("touchstart", way[0]!);
  for (const at of way.slice(1)) {
    // A move in the same millisecond as the one before is passed over by PanResponder, and a fast machine makes one.
    const last = Date.now();
    while (Date.now() <= last) await new Promise((done) => setTimeout(done, 1));
    await send("touchmove", at);
  }
  await send("touchend", []);
  await settle();
};

test("two fingers zoom, and a swipe goes to the next one or puts it away", async () => {
  await show([["One.png", "Two.png"]]);
  await open();
  await fingers([[-50, 0], [50, 0]], [[-100, 0], [100, 0]]);
  expect(drawn()).toEqual({ x: 0, y: 0, scale: 2 });
  await key("0");
  await new Promise((done) => setTimeout(done, 250));
  await fingers([[0, 0]], [[-30, 0]], [[-120, 0]]);
  await laidOut();
  expect(find("agent-mail-picture-count")!.textContent).toBe("2 of 2");
  await fingers([[0, 0]], [[-30, 0]], [[-120, 0]]);
  expect(find("agent-mail-picture-count")!.textContent).toBe("2 of 2");
  await fingers([[0, 0]], [[0, 40]], [[0, 140]]);
  expect(find("agent-mail-picture-view")).toBeNull();
});

test("the zoom key makes it larger, and then says it fits it", async () => {
  await show();
  await open();
  const label = () => find("agent-mail-picture-zoom")!.getAttribute("aria-label");
  expect(label()).toBe("Zoom in");
  await press("agent-mail-picture-zoom");
  expect(label()).toBe("Fit the picture");
  await press("agent-mail-picture-zoom");
  expect(label()).toBe("Zoom in");
});

test("a copy or a download that failed says so", async () => {
  Object.assign(globalThis, { ClipboardItem: class {} });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async () => Promise.reject(new Error("no")) } });
  Object.assign(URL, { createObjectURL: undefined });
  await show();
  await press("agent-mail-picture");
  await press("agent-mail-picture-copy");
  expect(find("agent-mail-picture-said")!.textContent).toBe("Didn’t copy");
  await press("agent-mail-picture-keep");
  expect(find("agent-mail-picture-said")!.textContent).toBe("Didn’t download");
});

test("the keys make it larger, smaller and fit it", async () => {
  await show();
  await open();
  await key("+");
  await new Promise((done) => setTimeout(done, 250));
  expect(drawn().scale).toBe(1.5);
  // Larger, an arrow moves about it, up to its edge.
  await key("ArrowRight");
  await new Promise((done) => setTimeout(done, 250));
  expect(drawn()).toEqual({ x: -250, y: 0, scale: 1.5 });
  await key("0");
  await new Promise((done) => setTimeout(done, 250));
  expect(drawn().scale).toBe(1);
});

test("Escape closes the picture and not the thread", async () => {
  const page = await show();
  await press("agent-mail-picture");
  await key("Escape");
  expect(find("agent-mail-picture-view")).toBeNull();
  expect(page.closed).toBe(0);
  await key("Escape");
  expect(page.closed).toBe(1);
});

test("the browser's Back closes the picture, and closing it leaves no step behind", async () => {
  await show();
  const before = JSON.stringify(window.history.state);
  await press("agent-mail-picture");
  await act(async () => window.history.back());
  await settle();
  expect(find("agent-mail-picture-view")).toBeNull();
  await press("agent-mail-picture");
  await press("agent-mail-picture-close");
  expect(JSON.stringify(window.history.state)).toBe(before);
});

test("it goes through every picture of the thread, and stops at the ends", async () => {
  const page = await show([["One.png"], ["Two.png", "Three.png"]]);
  await press("agent-mail-picture", 1);
  const says = () => [find("agent-mail-picture-count")!.textContent, find("agent-mail-picture-room")!.querySelector("[aria-label]")!.getAttribute("aria-label")];
  await laidOut();
  expect(says()).toEqual(["2 of 3", "Two.png"]);
  await press("agent-mail-picture-after");
  await laidOut();
  expect(says()).toEqual(["3 of 3", "Three.png"]);
  await key("ArrowRight");
  expect(find("agent-mail-picture-count")!.textContent).toBe("3 of 3");
  for (const _ of [1, 2, 3]) await key("ArrowLeft");
  await laidOut();
  expect(says()).toEqual(["1 of 3", "One.png"]);
  // Each was read for its message, and never again for the viewer.
  expect(page.reads).toHaveLength(3);
});

test("one that did not load can be asked for again", async () => {
  const page = await show([["Ramp.png"]], [2000, 1000], 1);
  expect(find("agent-mail-picture")).toBeNull();
  await press("agent-mail-picture-failed");
  expect(find("agent-mail-picture")).not.toBeNull();
  expect(page.reads).toHaveLength(2);
});

test("one whose size can't be read is drawn whole, and still opens, in the whole room", async () => {
  await show([["Ramp.png"]], null);
  const ink = [...find("agent-mail-picture")!.querySelectorAll<HTMLElement>("div")].find((each) => each.style.backgroundImage !== "")!;
  expect(getComputedStyle(ink).backgroundSize).toBe("contain");
  await open();
  expect(find("agent-mail-picture-full")!.style.width).toBe("1000px");
});

test("Copy puts it on the clipboard and says so; Download saves it under its name", async () => {
  const written: { "image/png": Promise<Blob> }[] = [];
  Object.assign(globalThis, { ClipboardItem: class { constructor(readonly what: { "image/png": Promise<Blob> }) {} } });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async (items: { what: { "image/png": Promise<Blob> } }[]) => void written.push(items[0]!.what) } });
  Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
  const saved: string[] = [];
  jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
  await show();
  await press("agent-mail-picture");
  await press("agent-mail-picture-copy");
  expect((await written[0]!["image/png"]).type).toBe("image/png");
  expect(find("agent-mail-picture-said")!.textContent).toBe("Copied");
  await press("agent-mail-picture-keep");
  expect(saved).toEqual(["Ramp.png"]);
});

test("one going with a reply opens before it is sent", async () => {
  jest.spyOn(Image, "getSize").mockImplementation(((_: string, done: (w: number, h: number) => void) => done(400, 300)) as never);
  Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
  const port: FilesPort = { store: async () => ({ ok: true, leaf: leafOf() }), read: async () => null };
  const files = ["Before.png", "After.png"].map((name) => new Upload(new Blob(["x"], { type: "image/png" }), name, port));
  await draw(createElement(Shelf, { quotes: [], files, onDropQuote: () => undefined, onDropFile: () => undefined, locked: false }));
  await press("agent-mail-attached-open", 1);
  expect(find("agent-mail-picture-count")!.textContent).toBe("2 of 2");
  expect(find("agent-mail-picture-view")!.textContent).toContain("After.png");
});

test("a picture is drawn as large as the room lets it be, and never past its own size", () => {
  expect(fitted({ width: 2000, height: 1000 }, ROOM)).toEqual({ width: 1000, height: 500 });
  expect(fitted({ width: 1000, height: 2000 }, ROOM)).toEqual({ width: 350, height: 700 });
  expect(fitted({ width: 120, height: 90 }, ROOM)).toEqual({ width: 120, height: 90 });
});

test("where it stands: the point under the hand stays, and a side that fits stays in the middle", () => {
  expect(zoomed(FITTED, 3, { x: 100, y: -20 })).toEqual({ scale: 3, x: -200, y: 40 });
  expect(held({ scale: 2, x: 900, y: 80 }, { width: 700, height: 300 }, ROOM)).toEqual({ scale: 2, x: 200, y: 0 });
  expect([pressScale(1), pressScale(2.5), pressScale(12)]).toEqual([2, 2.5, 4]);
  expect(on({ x: 0, y: 260 }, FITTED, { width: 1000, height: 500 })).toBe(false);
});
