/**
 * @jest-environment jsdom
 */

/**
 * THE NOTES-SIDE SCROLL RESTORE OF PAGE-RETURN MEMORY (SUPA-527): the phone note scroller, the web editor scroll
 * hook, the returned-page offset for a full-page slot (Mail), and the `notePageReturn` gate the Notes page uses.
 * The earlier `pageReturnMemoryLive.test.ts` mounts only Agent Mail, so the Notes half of the Notes↔Mail round trip
 * had no regression test (t-946 QA finding 1).
 *
 * SABOTAGE: drop the stamp check in `pageReturnMemory.scroll` and the changed-note tests fail (the old offset is
 * reused); skip `pending.current = noteScroll?.read()` in `useNoteScroll` and the phone restore test fails; gate the
 * restore on the window height instead of the scroller's measured layout height and the bottom safe-area test fails;
 * skip `memory.release?.()` in `rememberEditorScroll` and the desktop hook-wiring test fails (later scrolls stay
 * dropped forever); capture the offset once on mount instead of after the content measurement and the "tall enough"
 * test fails; drop `noteScroll?.keep(y)` or `onContentSizeChange` in `noteScroller` and the scroller wiring test
 * fails; drop the `onLayout` prop in `noteScroller` and every measured-viewport test fails; drop the input listeners
 * in the settle watcher and the compact-web release test fails; drop the keydown listener and the keyboard release
 * test fails; release the web hold on three quiet frames instead of on reader input and the late re-measure
 * (360->602) regression test fails; drop the `returned` branch in `usePageScroll` and the returned-page test fails;
 * drop `forgetPageScrolls` and the clear test fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useEffect, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { EditorState } from "../features/console/files/editor";
import { emptyEditor } from "../features/console/files/editor";
import { noteScroller } from "../features/console/files/noteEditor/scroller";
import { useNoteScroll } from "../features/console/files/noteEditor/noteScroll";
import { takeWantedThread, wantThreadIn } from "../features/console/files/comments/wantedThread";
import type { NoteView } from "../features/console/files/noteEditor/view";
import { rememberEditorScroll } from "../features/console/files/liveEditorWeb/editorScroll";
import { forgetPageScrolls, leftAt, rememberScroll, usePageScroll } from "../features/console/panes/browsePane/pageScroll";
import { forgetPageReturn, notePageReturn, pageReturnFor } from "../features/console/pageReturnMemory";

const WORKSPACE = "w-notes";
const READER = "@ada";
const NOTE = "inbox/a.md";
const KEY = `note:${NOTE}`;
const STAMP = "e1\u001f5";

const noteState = (over: Partial<EditorState> = {}): EditorState => ({
  ...emptyEditor,
  path: NOTE,
  baseline: "hello",
  draft: "hello",
  etag: "e1",
  ...over,
});

type NoteScrollHook = ReturnType<typeof useNoteScroll>;

/** The phone scroller surface around a note, with the props `noteScroller` reads. */
function phoneView(
  hook: NoteScrollHook,
  scrollTo = jest.fn(),
  scroller: { current: { scrollTo: jest.Mock } | null } = { current: { scrollTo } },
) {
  const view = {
    padding: { viewport: { top: 0, bottom: 0 }, content: { top: 0, bottom: 0 } },
    scroller,
    styles: { scroll: {} },
    moving: { current: false },
    settledAt: { current: 0 },
    offset: { current: 0 },
    pageView: false,
    noteScroll: hook.noteScroll,
    onNoteHeight: hook.onNoteHeight,
    onNoteViewport: hook.onNoteViewport,
    onReadScroll: jest.fn(),
  } as unknown as NoteView;
  const tree = noteScroller(view, null) as ReactElement<{
    children: ReactElement<{
      onScroll: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
      onContentSizeChange: (width: number, height: number) => void;
      onLayout: (event: { nativeEvent: { layout: { height: number } } }) => void;
      onScrollBeginDrag: () => void;
    }>;
  }>;
  return { view, scroll: tree.props.children, scrollTo };
}

const layoutNote = (view: ReturnType<typeof phoneView>, height: number) => {
  view.scroll.props.onLayout({ nativeEvent: { layout: { height } } });
};

let roots: { root: Root; host: HTMLElement }[];

const mount = (element: ReturnType<typeof createElement>): Root => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  roots.push({ root, host });
  act(() => root.render(element));
  return root;
};

const unmount = (root: Root) => {
  const found = roots.find((each) => each.root === root);
  if (found !== undefined) roots = roots.filter((each) => each !== found);
  act(() => root.unmount());
  found?.host.remove();
};

afterEach(() => {
  while (roots.length > 0) {
    const { root, host } = roots.pop()!;
    act(() => root.unmount());
    host.remove();
  }
  forgetPageReturn();
  forgetPageScrolls();
});

/**
 * A manual frame clock: the phone restore re-applies the kept offset while the document is still measuring its lines
 * (stopping its frame watcher after three quiet frames but keeping the hold until reader input or `release()`).
 * Frames are queued here and run only when a test asks.
 */
let frames: Map<number, FrameRequestCallback>;
let nextFrameId: number;
const realRaf = globalThis.requestAnimationFrame;
const realCancelRaf = globalThis.cancelAnimationFrame;
beforeEach(() => {
  frames = new Map();
  nextFrameId = 1;
  Object.defineProperty(globalThis, "requestAnimationFrame", {
    configurable: true,
    value: (callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      frames.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(globalThis, "cancelAnimationFrame", {
    configurable: true,
    value: (id: number) => void frames.delete(id),
  });
});
afterEach(() => {
  if (realRaf === undefined) Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  else Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: realRaf });
  if (realCancelRaf === undefined) Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
  else Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: realCancelRaf });
});

const flushFrames = (count = 1): void => {
  for (let i = 0; i < count; i += 1) {
    const due = [...frames.values()];
    frames.clear();
    for (const callback of due) callback(0);
  }
};

test("a phone note keeps its scroll position across leaving for Mail and returning, and restores it once tall enough", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  const scrollTo = jest.fn();
  const scroller = { current: { scrollTo } as unknown as never };
  let seen: NoteScrollHook | null = null;
  const Draw = ({ state }: { state: EditorState }) => {
    seen = useNoteScroll(page, state, scroller, true);
    return null;
  };

  // First visit: the note is scrolled down, and the scroller keeps where it was left.
  const first = mount(createElement(Draw, { state: noteState() }));
  const firstView = phoneView(seen!);
  expect(seen!.noteScroll!.read()).toBe(0);
  act(() => firstView.scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 240 } } }));
  expect(page.scroll(KEY, STAMP)).toBe(240);
  expect(firstView.view.offset.current).toBe(240);
  unmount(first);

  // Back from Mail: a fresh hook mount reads the kept position, but waits for the note to be tall enough at the
  // scroller's own measured viewport height (300 here).
  mount(createElement(Draw, { state: noteState() }));
  const back = phoneView(seen!);
  expect(seen!.noteScroll!.read()).toBe(240);
  layoutNote(back, 300);
  act(() => back.scroll.props.onContentSizeChange(0, 120));
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => back.scroll.props.onContentSizeChange(0, 600));
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 240, animated: false });
  // The document is still measuring its lines (CodeMirror lays out in steps): keep the kept offset on each size.
  act(() => back.scroll.props.onContentSizeChange(0, 900));
  expect(scrollTo).toHaveBeenCalledTimes(2);
  // Once the layout has held still for three frames, a later re-measure must not pull the reader back.
  flushFrames(3);
  act(() => back.scroll.props.onContentSizeChange(0, 1200));
  expect(scrollTo).toHaveBeenCalledTimes(2);

  // A refreshed note is different content: the reused offset is reverted and it opens at the top.
  page.keepScroll(KEY, 300, STAMP);
  const changed = noteState({ etag: "e2" });
  let changedSeen: NoteScrollHook | null = null;
  const DrawChanged = () => {
    changedSeen = useNoteScroll(page, changed, scroller, true);
    return null;
  };
  const third = mount(createElement(DrawChanged));
  const changedView = phoneView(changedSeen!);
  expect(changedSeen!.noteScroll!.read()).toBe(0);
  expect(page.scroll(KEY, STAMP)).toBeNull();
  scrollTo.mockClear();
  layoutNote(changedView, 300);
  act(() => changedView.scroll.props.onContentSizeChange(0, 900));
  expect(scrollTo).not.toHaveBeenCalled();
  unmount(third);
});

test("a phone note waits for a reachable height at the scroller's measured viewport, not merely height > offset (webview estimate)", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const scrollTo = jest.fn();
  const scroller = { current: { scrollTo } as unknown as never };
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    seen = useNoteScroll(page, noteState(), scroller, true);
    return null;
  };
  mount(createElement(Draw));
  const view = phoneView(seen!);
  // The scroller's own viewport height is 844 here.
  layoutNote(view, 844);
  // The guest's first estimate is 0.6 of the window: taller than 240, but there is no scroll range at 844 viewport.
  act(() => view.scroll.props.onContentSizeChange(0, 506));
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => view.scroll.props.onContentSizeChange(0, 1100));
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 240, animated: false });
  flushFrames(3);
  act(() => view.scroll.props.onContentSizeChange(0, 9000));
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

test("the bottom safe-area band, including the exact bottom, restores: the gate uses the scroller viewport height, not the window height", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  // iPhone 390×844 with insets.top = 59: the note ScrollView sits inside ScreenViewport's top padding, so its own
  // viewport height is 844 - 59 = 785. Content 13,785, saved y 13,000 (the exact bottom: 13,000 + 785 = 13,785).
  page.keepScroll(KEY, 13000, STAMP);
  const scrollTo = jest.fn();
  const scroller = { current: { scrollTo } as unknown as never };
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    seen = useNoteScroll(page, noteState(), scroller, true);
    return null;
  };
  const first = mount(createElement(Draw));
  const view = phoneView(seen!);
  act(() => view.scroll.props.onContentSizeChange(0, 13785));
  // Content arrived before the scroller's layout height was measured: wait rather than assume the window height.
  expect(scrollTo).not.toHaveBeenCalled();
  layoutNote(view, 785);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 13000, animated: false });
  flushFrames(3);

  // One pixel short of the scroller's reachable range still waits.
  unmount(first);
  forgetPageReturn();
  const tighter = pageReturnFor(WORKSPACE, "private", READER);
  tighter.keepScroll(KEY, 13000, STAMP);
  scrollTo.mockClear();
  const Tight = () => {
    seen = useNoteScroll(tighter, noteState(), scroller, true);
    return null;
  };
  mount(createElement(Tight));
  const tightView = phoneView(seen!);
  layoutNote(tightView, 785);
  act(() => tightView.scroll.props.onContentSizeChange(0, 13784));
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => tightView.scroll.props.onContentSizeChange(0, 13785));
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

test("a web phone restore holds the kept offset through layout drift and late re-measures until the reader acts (360->602 regression)", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const node = { scrollTop: 0, scrollHeight: 600 };
  const scrollTo = jest.fn(({ y }: { y: number; animated: boolean }) => {
    node.scrollTop = Math.min(y, Math.max(0, node.scrollHeight - 300));
  });
  const scroller = {
    current: { scrollTo, getScrollableNode: () => node } as unknown as never,
  };
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    seen = useNoteScroll(page, noteState(), scroller, true);
    return null;
  };
  mount(createElement(Draw));
  const view = phoneView(seen!, scrollTo as unknown as jest.Mock, scroller as unknown as { current: { scrollTo: jest.Mock } | null });
  layoutNote(view, 300);
  act(() => view.scroll.props.onContentSizeChange(0, 600));
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(node.scrollTop).toBe(240);

  // CodeMirror measures more lines above: the browser's scroll anchoring moves the offset off the kept one.
  node.scrollHeight = 800;
  node.scrollTop = 420;
  flushFrames(1);
  expect(scrollTo).toHaveBeenCalledTimes(2);
  expect(node.scrollTop).toBe(240);

  node.scrollHeight = 900;
  node.scrollTop = 420;
  flushFrames(1);
  expect(scrollTo).toHaveBeenCalledTimes(3);
  expect(node.scrollTop).toBe(240);

  // Height holds still and the scroller is at the kept offset for three frames. The frame watcher stops polling,
  // but the hold is NOT released: CodeMirror can pause for frames and then measure again (the fixture's phone
  // restore drifted 360->602 exactly like this), so a later anchoring scroll or content-size change still puts the
  // kept offset back.
  flushFrames(3);
  node.scrollTop = 420;
  act(() => view.scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 420 } } }));
  expect(node.scrollTop).toBe(240);
  expect(page.scroll(KEY, STAMP)).toBe(240);

  node.scrollTop = 420;
  node.scrollHeight = 1000;
  act(() => view.scroll.props.onContentSizeChange(0, 1000));
  expect(node.scrollTop).toBe(240);
  const afterLate = scrollTo.mock.calls.length;

  // A reader gesture or an explicit release ends the hold: later layout no longer pulls the reader back.
  act(() => seen!.noteScroll!.release!());
  node.scrollTop = 420;
  act(() => view.scroll.props.onContentSizeChange(0, 1200));
  expect(scrollTo).toHaveBeenCalledTimes(afterLate);
  expect(node.scrollTop).toBe(420);
});

test("on compact web a genuine wheel or touch gesture releases the restore hold so the reader's scroll is kept", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const ears: Record<string, (() => void)[]> = {};
  const node = {
    scrollTop: 0,
    scrollHeight: 800,
    addEventListener: (kind: string, hear: () => void) => {
      (ears[kind] ??= []).push(hear);
    },
    removeEventListener: (kind: string, hear: () => void) => {
      ears[kind] = (ears[kind] ?? []).filter((each) => each !== hear);
    },
  };
  const scrollTo = jest.fn(({ y }: { y: number; animated: boolean }) => {
    node.scrollTop = Math.min(y, Math.max(0, node.scrollHeight - 300));
  });
  const scroller = { current: { scrollTo, getScrollableNode: () => node } as unknown as never };
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    seen = useNoteScroll(page, noteState(), scroller, true);
    return null;
  };
  mount(createElement(Draw));
  const view = phoneView(seen!, scrollTo as unknown as jest.Mock, scroller as unknown as { current: { scrollTo: jest.Mock } | null });
  layoutNote(view, 300);
  act(() => view.scroll.props.onContentSizeChange(0, 800));
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(ears.wheel?.length).toBe(1);
  expect(ears.touchstart?.length).toBe(1);
  expect(ears.pointerdown?.length).toBe(1);

  // The reader wheels: the hold ends at once and the next scroll position is kept, not dropped as drift.
  act(() => {
    for (const hear of [...(ears.wheel ?? [])]) hear();
  });
  expect(ears.wheel?.length).toBe(0);
  act(() => view.scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 420 } } }));
  expect(page.scroll(KEY, STAMP)).toBe(420);
});

test("on compact web a key press releases the restore hold so a keyboard scroll is kept", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const ears: Record<string, (() => void)[]> = {};
  const node = {
    scrollTop: 0,
    scrollHeight: 800,
    addEventListener: (kind: string, hear: () => void) => {
      (ears[kind] ??= []).push(hear);
    },
    removeEventListener: (kind: string, hear: () => void) => {
      ears[kind] = (ears[kind] ?? []).filter((each) => each !== hear);
    },
  };
  const scrollTo = jest.fn(({ y }: { y: number; animated: boolean }) => {
    node.scrollTop = Math.min(y, Math.max(0, node.scrollHeight - 300));
  });
  const scroller = { current: { scrollTo, getScrollableNode: () => node } as unknown as never };
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    seen = useNoteScroll(page, noteState(), scroller, true);
    return null;
  };
  mount(createElement(Draw));
  const view = phoneView(seen!, scrollTo as unknown as jest.Mock, scroller as unknown as { current: { scrollTo: jest.Mock } | null });
  layoutNote(view, 300);
  act(() => view.scroll.props.onContentSizeChange(0, 800));
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(ears.wheel?.length).toBe(1);

  // A key press (arrow, PageDown, Home/End, or typing that moves the caret) has no pointer or wheel event on the
  // scroller; it still ends the hold, so what the keyboard scrolled to is kept rather than pulled back.
  act(() => void document.dispatchEvent(new Event("keydown")));
  expect(ears.wheel?.length).toBe(0);
  act(() => view.scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 420 } } }));
  expect(page.scroll(KEY, STAMP)).toBe(420);
});

test("a stale scroll event after the phone note scroller unmounts does not wipe the kept offset", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const scrollTo = jest.fn();
  const scroller = { current: { scrollTo } as unknown as { scrollTo: jest.Mock } | null };
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    seen = useNoteScroll(page, noteState(), scroller as unknown as never, true);
    return null;
  };
  mount(createElement(Draw));
  const view = phoneView(seen!, scrollTo, scroller);
  // The scroller is gone: react-native-web's scroll-end timer still reports its detached node at 0.
  scroller.current = null;
  act(() => view.scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 0 } } }));
  expect(page.scroll(KEY, STAMP)).toBe(240);
});

test("a data re-render asking for the same memory again does not re-arm a consumed phone restore", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const scrollTo = jest.fn();
  const scroller = { current: { scrollTo } as unknown as never };
  let rerender: () => void = () => {};
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    const [, setTick] = useState(0);
    rerender = () => setTick((n) => n + 1);
    // Each render asks the memory for its handle, as BrowseDocument did on every data render.
    seen = useNoteScroll(pageReturnFor(WORKSPACE, "private", READER), noteState(), scroller, true);
    return null;
  };
  mount(createElement(Draw));
  const first = phoneView(seen!);
  layoutNote(first, 300);
  act(() => first.scroll.props.onContentSizeChange(0, 600));
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 240, animated: false });
  flushFrames(3);

  act(() => rerender());
  const again = phoneView(seen!);
  act(() => again.scroll.props.onContentSizeChange(0, 900));
  expect(scrollTo).toHaveBeenCalledTimes(1);

  // A clear ends the handle; the next render gets a fresh one and can arm for the new scope.
  forgetPageReturn();
  act(() => rerender());
  expect(pageReturnFor(WORKSPACE, "private", READER)).not.toBe(page);
});

test("without a handle the note has no scroll memory; off a phone the page scroller hooks are null", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const scroller = { current: { scrollTo: jest.fn() } as unknown as never };
  let off: NoteScrollHook | null = null;
  let desktop: NoteScrollHook | null = null;
  const Off = () => {
    off = useNoteScroll(null, noteState(), scroller, true);
    return null;
  };
  const Desktop = () => {
    desktop = useNoteScroll(page, noteState(), scroller, false);
    return null;
  };
  mount(createElement(Off));
  expect(off!.noteScroll).toBeNull();
  expect(off!.onNoteHeight).toBeNull();
  expect(off!.onNoteViewport).toBeNull();
  mount(createElement(Desktop));
  expect(desktop!.noteScroll!.read()).toBe(240);
  expect(desktop!.onNoteHeight).toBeNull();
  expect(desktop!.onNoteViewport).toBeNull();
});

test("the Notes page gate only returns memory for a known role and a reader", () => {
  roots = [];
  const owner = { id: WORKSPACE, role: "owner" };
  expect(notePageReturn(owner, READER)).not.toBeNull();
  expect(notePageReturn({ id: WORKSPACE, role: "member" }, READER)).not.toBeNull();
  expect(notePageReturn({ id: WORKSPACE, role: "unknown-role" }, READER)).toBeNull();
  expect(notePageReturn(owner, undefined)).toBeNull();
  expect(notePageReturn(owner, "")).toBeNull();
  expect(notePageReturn(null, READER)).toBeNull();
  // The owner handle keeps at the private clearance and a member handle at team: neither reads the other.
  const first = notePageReturn(owner, READER)!;
  first.keepScroll(KEY, 180, STAMP);
  expect(notePageReturn(owner, READER)!.scroll(KEY, STAMP)).toBe(180);
  expect(notePageReturn({ id: WORKSPACE, role: "member" }, READER)!.scroll(KEY, STAMP)).toBeNull();
});

test("desktop web restores its kept offset through the real hook once and keeps the reader's later scrolls", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 180, STAMP);
  const scroller = { current: null };
  const dom = document.createElement("div");
  const edit = { scrollDOM: dom } as unknown as Parameters<typeof rememberEditorScroll>[0];
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    const hook = useNoteScroll(page, noteState(), scroller, false);
    seen = hook;
    useEffect(
      () => (hook.noteScroll === null ? undefined : rememberEditorScroll(edit, hook.noteScroll)),
      [hook.noteScroll],
    );
    return null;
  };
  const first = mount(createElement(Draw));
  expect(seen!.noteScroll!.read()).toBe(180);
  expect(dom.scrollTop).toBe(0);
  flushFrames(1);
  expect(dom.scrollTop).toBe(180);

  // Later scrolls are the reader's: they must be kept, not dropped as layout drift under a frozen pending offset.
  dom.scrollTop = 260;
  act(() => void dom.dispatchEvent(new Event("scroll")));
  expect(page.scroll(KEY, STAMP)).toBe(260);

  // Leaving and coming back restores the new position, and another scroll is kept again.
  unmount(first);
  dom.scrollTop = 0;
  const second = mount(createElement(Draw));
  flushFrames(1);
  expect(dom.scrollTop).toBe(260);
  dom.scrollTop = 320;
  act(() => void dom.dispatchEvent(new Event("scroll")));
  expect(page.scroll(KEY, STAMP)).toBe(320);
  unmount(second);
});

test("the web editor puts a kept offset back when it mounts on the same note and keeps it as it scrolls", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 180, STAMP);
  const memory = (stamp: string) => ({
    read: () => page.scroll(KEY, stamp) ?? 0,
    keep: (y: number) => page.keepScroll(KEY, y, stamp),
  });
  const dom = document.createElement("div");
  const edit = { scrollDOM: dom } as unknown as Parameters<typeof rememberEditorScroll>[0];
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 1;
  const requestAnimationFrame = jest.fn((callback: FrameRequestCallback) => {
    const id = nextFrame++;
    frames.set(id, callback);
    return id;
  });
  const cancelAnimationFrame = jest.fn((id: number) => void frames.delete(id));
  const original = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: requestAnimationFrame });
  Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: cancelAnimationFrame });
  try {
    const stop = rememberEditorScroll(edit, memory(STAMP));
    // Scrolling after mount keeps the new position under the same stamp.
    dom.scrollTop = 260;
    dom.dispatchEvent(new Event("scroll"));
    expect(page.scroll(KEY, STAMP)).toBe(260);
    // The queued frame puts the remembered position back.
    const [id, frame] = [...frames][0]!;
    frames.delete(id);
    frame(0);
    expect(dom.scrollTop).toBe(180);
    // Unmounting stops keeping.
    stop();
    dom.scrollTop = 400;
    dom.dispatchEvent(new Event("scroll"));
    expect(page.scroll(KEY, STAMP)).toBe(260);

    // Changed content reads as no offset: nothing is put back, and no frame is queued.
    dom.scrollTop = 0;
    const changed = rememberEditorScroll(edit, memory("e2\u001f5"));
    expect(frames.size).toBe(0);
    expect(dom.scrollTop).toBe(0);
    changed();

    // A pending frame is cancelled on unmount.
    page.keepScroll(KEY, 90, STAMP);
    cancelAnimationFrame.mockClear();
    const pending = rememberEditorScroll(edit, memory(STAMP));
    expect(frames.size).toBe(1);
    pending();
    expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
  } finally {
    if (original.requestAnimationFrame === undefined) Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    else Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: original.requestAnimationFrame });
    if (original.cancelAnimationFrame === undefined) Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
    else Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: original.cancelAnimationFrame });
  }
});

test("a page back from a full-page slot restores where it was left, and forgetPageScrolls clears it", () => {
  roots = [];
  const page = "1-projects/a.md";
  rememberScroll(page, 180);
  expect(leftAt(page)).toBe(180);
  let seen = 0;
  const Draw = ({ returned }: { returned: boolean }) => {
    seen = usePageScroll(page, returned);
    return null;
  };
  const root = mount(createElement(Draw, { returned: false }));
  // First visit is not a return: it opens at the top.
  expect(seen).toBe(0);
  act(() => root.render(createElement(Draw, { returned: true })));
  expect(seen).toBe(180);
  act(() => root.render(createElement(Draw, { returned: false })));
  expect(seen).toBe(180);
  forgetPageScrolls();
  expect(leftAt(page)).toBe(0);
  act(() => root.render(createElement(Draw, { returned: true })));
  expect(seen).toBe(0);
});

/** A phone note scrolled to 240 and come back to, over a made-up page scroller `height` tall. */
function returnedNote(height: number) {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const heard = new Map<string, () => void>();
  const node = {
    scrollTop: 0,
    scrollHeight: height,
    addEventListener: (kind: string, hear: () => void) => void heard.set(kind, hear),
    removeEventListener: (kind: string) => void heard.delete(kind),
  };
  const scrollTo = jest.fn(({ y }: { y: number; animated: boolean }) => {
    node.scrollTop = Math.min(y, Math.max(0, node.scrollHeight - 300));
  });
  const scroller = { current: { scrollTo, getScrollableNode: () => node } as unknown as never };
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    seen = useNoteScroll(page, noteState(), scroller, true);
    return null;
  };
  mount(createElement(Draw));
  const view = phoneView(seen!, scrollTo as unknown as jest.Mock, scroller as unknown as { current: { scrollTo: jest.Mock } | null });
  layoutNote(view, 300);
  act(() => view.scroll.props.onContentSizeChange(0, height));
  const scrolled = (y: number) => {
    node.scrollTop = y;
    act(() => view.scroll.props.onScroll({ nativeEvent: { contentOffset: { y } } }));
  };
  return { page, node, heard, scrollTo, scrolled, read: () => seen!.noteScroll!.read() };
}

test("a note that came back too short for its kept offset still scrolls under the reader's hand", () => {
  const { node, heard, scrollTo, scrolled } = returnedNote(400);
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => heard.get("touchstart")!());
  scrolled(60);
  expect(node.scrollTop).toBe(60);
});

test("a press outside the page, as on a heading in the note's menu, lets the page go where it is sent", () => {
  const { node, scrolled } = returnedNote(900);
  expect(node.scrollTop).toBe(240);
  act(() => void document.dispatchEvent(new Event("pointerdown")));
  scrolled(500);
  expect(node.scrollTop).toBe(500);
});

test("a comment asked for decides where the note opens, not where it was left", () => {
  wantThreadIn(NOTE, "abcd");
  const { node, scrollTo, scrolled } = returnedNote(900);
  expect(scrollTo).not.toHaveBeenCalled();
  scrolled(500);
  expect(node.scrollTop).toBe(500);
  takeWantedThread(NOTE, () => true);
});

test("a comment asked for in the note already open is not pulled back to the kept offset", () => {
  const { node, scrolled } = returnedNote(900);
  expect(node.scrollTop).toBe(240);
  act(() => wantThreadIn(NOTE, "abcd"));
  scrolled(500);
  expect(node.scrollTop).toBe(500);
  takeWantedThread(NOTE, () => true);
});

/** The same return in the app, where the scroller answers with a view's number rather than a DOM node. */
function returnedInApp(height: number) {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const scrollTo = jest.fn();
  const scroller = { current: { scrollTo, getScrollableNode: () => 42 } as unknown as never };
  let seen: NoteScrollHook | null = null;
  const Draw = () => {
    seen = useNoteScroll(page, noteState(), scroller, true);
    return null;
  };
  mount(createElement(Draw));
  const view = phoneView(seen!, scrollTo, scroller as unknown as { current: { scrollTo: jest.Mock } | null });
  layoutNote(view, 300);
  act(() => view.scroll.props.onContentSizeChange(0, height));
  return { page, scrollTo, scrolled: (y: number) => act(() => view.scroll.props.onScroll({ nativeEvent: { contentOffset: { y } } })) };
}

test("in the app the restore lets go once the note has settled, so the caret over the keyboard can move the page", () => {
  const { page, scrollTo, scrolled } = returnedInApp(900);
  expect(scrollTo).toHaveBeenCalledWith({ y: 240, animated: false });
  flushFrames(3);
  scrollTo.mockClear();
  scrolled(500);
  expect(scrollTo).not.toHaveBeenCalled();
  expect(page.scroll(KEY, STAMP)).toBe(500);
});

test("in the app a note that came back too short for its kept offset goes where it is sent", () => {
  const { page, scrollTo, scrolled } = returnedInApp(400);
  scrolled(60);
  expect(scrollTo).not.toHaveBeenCalled();
  expect(page.scroll(KEY, STAMP)).toBe(60);
});

test("a comment asked for before the web editor's restore frame is not scrolled away from", () => {
  const dom = Object.assign(document.createElement("div"), { scrollTop: 0 });
  const stop = rememberEditorScroll({ scrollDOM: dom } as never, { read: () => 180, keep: () => {} });
  wantThreadIn(NOTE, "abcd");
  flushFrames(1);
  expect(dom.scrollTop).toBe(0);
  stop();
  takeWantedThread(NOTE, () => true);
});

test("a page is never opened where the same page of another workspace was left", () => {
  roots = [];
  let seen = 0;
  const Draw = ({ workspace, returned }: { workspace: string; returned: boolean }) => {
    seen = usePageScroll("", returned, workspace);
    return null;
  };
  // Home of one workspace, scrolled, then Mail, then another workspace's Home.
  const root = mount(createElement(Draw, { workspace: "a", returned: false }));
  rememberScroll("", 180, "a");
  act(() => root.render(createElement(Draw, { workspace: "b", returned: true })));
  expect(seen).toBe(0);
  act(() => root.render(createElement(Draw, { workspace: "a", returned: true })));
  expect(seen).toBe(180);
  // With no Mail between them, neither.
  act(() => root.render(createElement(Draw, { workspace: "b", returned: false })));
  expect(seen).toBe(0);
  forgetPageScrolls();
});
