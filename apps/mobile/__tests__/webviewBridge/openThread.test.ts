/**
 * @jest-environment jsdom
 */

/**
 * A tapped comment alert, or a link to a comment, opens the iOS editor at that comment (`webview/openThread.ts`,
 * `webview/host/useWantedThread.ts`). What a phone still has to show: the page landing on the right line.
 */

import { afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { commentUi, setActiveThread } from "../../features/console/files/comments/extension";
import { wantThreadIn } from "../../features/console/files/comments/wantedThread";
import { SETTLES_MS } from "../../features/console/files/webview/openThread";
import { scrollToThread, threadScroll, useWantedThread } from "../../features/console/files/webview/host/useWantedThread";
import { connect, createHostBridge, PROTOCOL_VERSION, type Wired } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const COMMENTED = [
  "# Pricing",
  "",
  "It is <!--c:k7f2-->free<!--/c:k7f2--> for now.",
  "",
  "```comments",
  'k7f2 "free"',
  "- 2026-09-27T07:30:12Z Codex: is it?",
  "```",
  "",
].join("\n");

beforeAll(() => {
  // jsdom has no layout, and opening a thread makes CodeMirror measure.
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () =>
    ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
});

let wired: Wired | null = null;
afterEach(() => {
  jest.restoreAllMocks();
  wired?.destroy();
  wired = null;
  document.body.replaceChildren();
});

/** Past the guest's microtask and CodeMirror's measuring frame. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const touch = (where: Element = wired!.view.contentDOM) => {
  const at = [{ clientX: 0, clientY: 0 }];
  where.dispatchEvent(Object.assign(new Event("touchstart", { bubbles: true }), { touches: at, targetTouches: at }));
};
const active = () => wired!.view.state.field(commentUi).active;

describe("the guest opens at a comment", () => {
  test("in a note it already holds, and says where the comment is", async () => {
    const onThreadAt = jest.fn();
    wired = connect({ doc: COMMENTED, editable: false }, { onThreadAt });
    wired.host.setThread("k7f2");
    expect(active()).toBe("k7f2");
    expect(wired.view.scrollDOM.querySelector<HTMLElement>(".cm-cmt-sheet-inline")!.textContent).toContain("is it?");
    await settle();
    expect(onThreadAt).toHaveBeenCalledWith(expect.any(Number));
    // Opening changes no text.
    expect(wired.changes).toEqual([]);
  });

  test("once the text arrives, when it was asked for first", async () => {
    wired = connect({ doc: "", editable: false });
    wired.host.setThread("k7f2");
    expect(active()).toBeNull();
    wired.host.setDoc("# Another note\n");
    await settle();
    expect(active()).toBeNull();
    wired.host.setDoc(COMMENTED);
    await settle();
    expect(active()).toBe("k7f2");
  });

  test("not when the ask was dropped before the text arrived", async () => {
    wired = connect({ doc: "", editable: false });
    wired.host.setThread("k7f2");
    wired.host.setThread(null);
    wired.host.setDoc(COMMENTED);
    await settle();
    expect(active()).toBeNull();
  });

  test("a page that starts over is asked again until the comment is open, and not after", () => {
    const posted: { type: string; thread?: string | null }[] = [];
    const host = createHostBridge((raw) => posted.push(JSON.parse(raw)), { onChange: () => {}, onSave: () => {} });
    const asked = () => {
      posted.length = 0;
      host.receive(JSON.stringify({ v: PROTOCOL_VERSION, type: "ready" }));
      return posted.filter((message) => message.type === "thread").map((message) => message.thread);
    };
    expect(asked()).toEqual([]);
    host.setThread("k7f2");
    expect(asked()).toEqual(["k7f2"]);
    host.receive(JSON.stringify({ v: PROTOCOL_VERSION, type: "thread-at", top: 40 }));
    expect(asked()).toEqual([]);
  });

  test("the place is sent again while the note settles, and not once the reader touches it or time is up", async () => {
    const onThreadAt = jest.fn();
    wired = connect({ doc: COMMENTED, editable: true }, { onThreadAt });
    const grow = async () => {
      onThreadAt.mockClear();
      wired!.view.dispatch({ changes: { from: 0, insert: "More\n" } });
      await settle();
      return onThreadAt.mock.calls.length;
    };
    wired.host.setThread("k7f2");
    await settle();
    expect(await grow()).toBeGreaterThan(0);
    touch();
    expect(await grow()).toBe(0);

    wired.host.setThread("k7f2");
    await settle();
    const later = Date.now() + SETTLES_MS + 1;
    jest.spyOn(Date, "now").mockReturnValue(later);
    expect(await grow()).toBe(0);
  });

  test("a reader who touched the saved copy keeps their place when the comment arrives", async () => {
    const onThreadAt = jest.fn();
    wired = connect({ doc: "# Pricing\n\nIt is free for now.\n", editable: true }, { onThreadAt });
    wired.host.setThread("k7f2");
    touch();
    wired.host.setDoc(COMMENTED);
    await settle();
    expect(active()).toBe("k7f2");
    expect(onThreadAt).not.toHaveBeenCalled();

    // The host was still told it is open: a page that starts over doesn't open what the reader has closed.
    wired.view.dispatch({ effects: setActiveThread.of(null) });
    wired.fromWebView(JSON.stringify({ v: PROTOCOL_VERSION, type: "ready" }));
    expect(active()).toBeNull();

    // Asked for again, after the touch: now it moves.
    wired.host.setThread("k7f2");
    await settle();
    expect(onThreadAt).toHaveBeenCalled();
  });

  test.each(["touchstart", "mousedown", "wheel", "keydown"])("%s on the open thread itself stops the page moving", async (type) => {
    const onThreadAt = jest.fn();
    wired = connect({ doc: COMMENTED, editable: true }, { onThreadAt });
    wired.host.setThread("k7f2");
    await settle();
    onThreadAt.mockClear();
    const sheet = wired.view.scrollDOM.querySelector(".cm-cmt-sheet-inline")!;
    if (type === "touchstart") touch(sheet);
    else sheet.dispatchEvent(new Event(type, { bubbles: true }));
    wired.view.dispatch({ changes: { from: 0, insert: "More\n" } });
    await settle();
    expect(onThreadAt).not.toHaveBeenCalled();
  });

  test("a copy opened while the first note settles isn't scrolled", async () => {
    const onThreadAt = jest.fn();
    wired = connect({ doc: COMMENTED, editable: true }, { onThreadAt });
    wired.host.setThread("k7f2");
    await settle();
    expect(onThreadAt).toHaveBeenCalled();
    onThreadAt.mockClear();
    wired.host.setThread(null);
    wired.host.setDoc(`A copy\n${COMMENTED}`);
    await settle();
    expect(onThreadAt).not.toHaveBeenCalled();
  });
});

describe("the host asks for it", () => {
  const Asks = ({ bridge, path }: { bridge: { setThread: (thread: string | null) => void }; path: string }) => {
    useWantedThread(bridge, path);
    return null;
  };

  test("when the note named by the link opens, once, and says so when another note opens", () => {
    const setThread = jest.fn();
    const bridge = { setThread };
    const root = createRoot(document.createElement("div"));
    const show = (path: string) => act(() => root.render(createElement(Asks, { bridge, path })));
    act(() => wantThreadIn("pricing.md", "k7f2"));
    show("other.md");
    expect(setThread).not.toHaveBeenCalledWith("k7f2");
    show("pricing.md");
    expect(setThread).toHaveBeenLastCalledWith("k7f2");
    setThread.mockClear();
    show("pricing.md");
    expect(setThread).not.toHaveBeenCalled();
    show("other.md");
    expect(setThread.mock.calls).toEqual([[null]]);
    show("pricing.md");
    expect(setThread).not.toHaveBeenCalledWith("k7f2");
    act(() => root.unmount());
  });

  test("the page scrolls the comment to its place, up or down, and only where the page is what scrolls", () => {
    expect(threadScroll({ editorTop: 100, threadTop: 2000, windowHeight: 800 })).toBe(1860);
    expect(threadScroll({ editorTop: -3000, threadTop: 2000, windowHeight: 800 })).toBe(-1240);
    expect(threadScroll({ editorTop: 100, threadTop: 143, windowHeight: 800 })).toBe(0);
    const measureInWindow = jest.fn((then: (x: number, y: number) => void) => then(0, 100));
    const scrollBy = jest.fn();
    const editor = { measureInWindow } as unknown as Parameters<typeof scrollToThread>[0];
    scrollToThread(editor, 2000, 800, scrollBy);
    expect(scrollBy).toHaveBeenCalledWith(1860);
    scrollToThread(editor, 2000, 800, undefined);
    expect(measureInWindow).toHaveBeenCalledTimes(1);
  });
});
