/** A phone note, its scroller and a hand-run frame clock, for the tests of coming back to where a note was left. */
import { afterEach, beforeEach, jest } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { EditorState } from "../features/console/files/editor";
import { emptyEditor } from "../features/console/files/editor";
import { noteScroller } from "../features/console/files/noteEditor/scroller";
import { useNoteScroll } from "../features/console/files/noteEditor/noteScroll";
import type { NoteView } from "../features/console/files/noteEditor/view";
import { forgetPageScrolls } from "../features/console/panes/browsePane/pageScroll";
import { forgetPageReturn } from "../features/console/pageReturnMemory";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const WORKSPACE = "w-notes";
export const READER = "@ada";
export const NOTE = "inbox/a.md";
export const KEY = `note:${NOTE}`;
export const STAMP = "e1\u001f5";

export const noteState = (over: Partial<EditorState> = {}): EditorState => ({
  ...emptyEditor,
  path: NOTE,
  baseline: "hello",
  draft: "hello",
  etag: "e1",
  ...over,
});

export type NoteScrollHook = ReturnType<typeof useNoteScroll>;

/** The phone scroller surface around a note, with the props `noteScroller` reads. */
export function phoneView(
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

export const layoutNote = (view: ReturnType<typeof phoneView>, height: number) => {
  view.scroll.props.onLayout({ nativeEvent: { layout: { height } } });
};

let roots: { root: Root; host: HTMLElement }[] = [];

export const mount = (element: ReturnType<typeof createElement>): Root => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  roots.push({ root, host });
  act(() => root.render(element));
  return root;
};

export const unmount = (root: Root) => {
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

export const flushFrames = (count = 1): void => {
  for (let i = 0; i < count; i += 1) {
    const due = [...frames.values()];
    frames.clear();
    for (const callback of due) callback(0);
  }
};
