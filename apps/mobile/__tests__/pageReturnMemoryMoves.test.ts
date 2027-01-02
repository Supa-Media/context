/**
 * @jest-environment jsdom
 */

/**
 * Coming back to where a page was left never holds it there: a reader's hand, a comment asked for, a settled note
 * in the app and another workspace each win over the kept offset (SUPA-527).
 */
import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { useNoteScroll } from "../features/console/files/noteEditor/noteScroll";
import { takeWantedThread, wantThreadIn } from "../features/console/files/comments/wantedThread";
import { rememberEditorScroll } from "../features/console/files/liveEditorWeb/editorScroll";
import { forgetPageScrolls, leftAt, rememberScroll, usePageScroll } from "../features/console/panes/browsePane/pageScroll";
import { pageReturnFor } from "../features/console/pageReturnMemory";
import { KEY, NOTE, READER, STAMP, WORKSPACE, flushFrames, layoutNote, mount, noteState, phoneView, type NoteScrollHook } from "./noteReturnFixture";

test("a page back from a full-page slot restores where it was left, and forgetPageScrolls clears it", () => {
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
