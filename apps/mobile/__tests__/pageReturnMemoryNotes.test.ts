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
 * reused); skip `pending.current = noteScroll?.read()` in `useNoteScroll` and the phone restore test fails; capture
 * the offset once on mount instead of after the content measurement and the "tall enough" test fails; drop
 * `noteScroll?.keep(y)` or `onContentSizeChange` in `noteScroller` and the scroller wiring test fails; drop the
 * `returned` branch in `usePageScroll` and the returned-page test fails; drop `forgetPageScrolls` and the clear test
 * fails.
 */
import { afterEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { EditorState } from "../features/console/files/editor";
import { emptyEditor } from "../features/console/files/editor";
import { noteScroller } from "../features/console/files/noteEditor/scroller";
import { useNoteScroll } from "../features/console/files/noteEditor/noteScroll";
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

/** The phone scroller surface around a note, with the props `noteScroller` reads. */
function phoneView(
  noteScroll: { read(): number; keep(y: number): void } | null,
  onNoteHeight: ((height: number) => void) | null,
  scrollTo = jest.fn(),
) {
  const view = {
    padding: { viewport: { top: 0, bottom: 0 }, content: { top: 0, bottom: 0 } },
    scroller: { current: { scrollTo } },
    styles: { scroll: {} },
    moving: { current: false },
    settledAt: { current: 0 },
    offset: { current: 0 },
    pageView: false,
    noteScroll,
    onNoteHeight,
    onReadScroll: jest.fn(),
  } as unknown as NoteView;
  const tree = noteScroller(view, null) as ReactElement<{
    children: ReactElement<{
      onScroll: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
      onContentSizeChange: (width: number, height: number) => void;
    }>;
  }>;
  return { view, scroll: tree.props.children, scrollTo };
}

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

test("a phone note keeps its scroll position across leaving for Mail and returning, and restores it once tall enough", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  const scrollTo = jest.fn();
  const scroller = { current: { scrollTo } as unknown as never };
  let seen: ReturnType<typeof useNoteScroll> | null = null;
  const Draw = ({ state }: { state: EditorState }) => {
    seen = useNoteScroll(page, state, scroller, true);
    return null;
  };

  // First visit: the note is scrolled down, and the scroller keeps where it was left.
  const first = mount(createElement(Draw, { state: noteState() }));
  const firstView = phoneView(seen!.noteScroll, seen!.onNoteHeight, scrollTo);
  expect(seen!.noteScroll!.read()).toBe(0);
  act(() => firstView.scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 240 } } }));
  expect(page.scroll(KEY, STAMP)).toBe(240);
  expect(firstView.view.offset.current).toBe(240);
  unmount(first);

  // Back from Mail: a fresh hook mount reads the kept position, but waits for the note to be tall enough.
  mount(createElement(Draw, { state: noteState() }));
  const back = phoneView(seen!.noteScroll, seen!.onNoteHeight, scrollTo);
  expect(seen!.noteScroll!.read()).toBe(240);
  act(() => back.scroll.props.onContentSizeChange(0, 120));
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => back.scroll.props.onContentSizeChange(0, 600));
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 240, animated: false });
  // A later re-measure must not pull the reader back.
  act(() => back.scroll.props.onContentSizeChange(0, 900));
  expect(scrollTo).toHaveBeenCalledTimes(1);

  // A refreshed note is different content: the reused offset is reverted and it opens at the top.
  page.keepScroll(KEY, 300, STAMP);
  const changed = noteState({ etag: "e2" });
  let changedSeen: ReturnType<typeof useNoteScroll> | null = null;
  const DrawChanged = () => {
    changedSeen = useNoteScroll(page, changed, scroller, true);
    return null;
  };
  const third = mount(createElement(DrawChanged));
  const changedView = phoneView(changedSeen!.noteScroll, changedSeen!.onNoteHeight, scrollTo);
  expect(changedSeen!.noteScroll!.read()).toBe(0);
  expect(page.scroll(KEY, STAMP)).toBeNull();
  scrollTo.mockClear();
  act(() => changedView.scroll.props.onContentSizeChange(0, 900));
  expect(scrollTo).not.toHaveBeenCalled();
  unmount(third);
});

test("without the flag handle, or off a phone, the note keeps nothing", () => {
  roots = [];
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(KEY, 240, STAMP);
  const scroller = { current: { scrollTo: jest.fn() } as unknown as never };
  let off: ReturnType<typeof useNoteScroll> | null = null;
  let desktop: ReturnType<typeof useNoteScroll> | null = null;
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
  mount(createElement(Desktop));
  expect(desktop!.noteScroll!.read()).toBe(240);
  expect(desktop!.onNoteHeight).toBeNull();
});

test("the Notes page gate only returns memory for the flag on, a known role and a reader", () => {
  roots = [];
  const owner = { id: WORKSPACE, role: "owner" };
  expect(notePageReturn(false, owner, READER)).toBeNull();
  expect(notePageReturn(true, owner, READER)).not.toBeNull();
  expect(notePageReturn(true, { id: WORKSPACE, role: "member" }, READER)).not.toBeNull();
  expect(notePageReturn(true, { id: WORKSPACE, role: "unknown-role" }, READER)).toBeNull();
  expect(notePageReturn(true, owner, undefined)).toBeNull();
  expect(notePageReturn(true, owner, "")).toBeNull();
  expect(notePageReturn(true, null, READER)).toBeNull();
  // The owner handle keeps at the private clearance and a member handle at team: neither reads the other.
  const first = notePageReturn(true, owner, READER)!;
  first.keepScroll(KEY, 180, STAMP);
  expect(notePageReturn(true, owner, READER)!.scroll(KEY, STAMP)).toBe(180);
  expect(notePageReturn(true, { id: WORKSPACE, role: "member" }, READER)!.scroll(KEY, STAMP)).toBeNull();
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
