/**
 * Where this note's scroller was in this session, kept in memory across a switch to Mail (SUPA-527): read back only
 * while the note is still the text it was read on (`pageReturnMemory.ts` drops a stale offset), and put back once the
 * document is tall enough for it — on a phone by the page scroller's first content measurement and its measured
 * viewport height, and on the web by the editor itself (`liveEditorWeb/editorScroll.ts`).
 */

import { useEffect, useMemo, useRef } from "react";
import type { ScrollView } from "react-native";
import type { PageReturn } from "../../pageReturnMemory";
import { threadWantedIn, useThreadAsks } from "../comments/wantedThread";
import type { EditorState } from "../editor";

/** A DOM scroll node the settle watcher listens on to let a genuine reader gesture end the hold (web only). */
interface ScrollInputNode {
  addEventListener?: (kind: string, hear: () => void, options?: { passive?: boolean }) => void;
  removeEventListener?: (kind: string, hear: () => void) => void;
}

type PageNode = { scrollTop: number; scrollHeight: number } & ScrollInputNode;

/** The page's own DOM scroller, or null in the app, whose `getScrollableNode` answers with a view's number. */
function scrollNodeOf(scroller: { current: ScrollView | null }): PageNode | null {
  const holder = scroller.current as unknown as { getScrollableNode?: () => unknown } | null;
  const node = typeof holder?.getScrollableNode === "function" ? holder.getScrollableNode() : null;
  return typeof node === "object" && node !== null ? (node as PageNode) : null;
}

export function useNoteScroll(
  pageReturn: PageReturn | null,
  state: EditorState,
  scroller: { current: ScrollView | null },
  compact: boolean,
): {
  noteScroll: { read(): number; keep(y: number): void; release(): void } | null;
  onNoteHeight: ((height: number) => void) | null;
  onNoteViewport: ((height: number) => void) | null;
} {
  const scrollSlot = useRef({ key: null as string | null, stamp: "" });
  scrollSlot.current = {
    key: state.path === null ? null : `note:${state.path}`,
    stamp: `${state.etag ?? "new"}\u001f${state.baseline.length}`,
  };
  // A comment asked for decides where this note opens (`wantedThread.ts`). Seen as the note is drawn, because the editor
  // takes the ask in its own effect, before the ones here run.
  const askedInto = useRef<string | null>(null);
  if (threadWantedIn(state.path)) askedInto.current = state.path;
  const asks = useThreadAsks();
  const pending = useRef(0);
  const armed = useRef<{ pageReturn: PageReturn; path: string } | null>(null);
  /** The last content height the scroller reported, rechecked when its own viewport height is first measured. */
  const lastHeight = useRef(0);
  /** The ScrollView's own layout height (window minus the top band held back outside it), reported by `onLayout`. */
  const measuredViewport = useRef(0);
  /** The frame checking whether the document has stopped measuring, and how many quiet frames it has held. */
  const settleFrame = useRef(0);
  const quietFrames = useRef(0);
  /** Removes the web input listeners that end the restore hold on a genuine reader scroll. */
  const stopInputWatch = useRef<(() => void) | null>(null);
  const cancelSettle = () => {
    if (settleFrame.current !== 0 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(settleFrame.current);
    settleFrame.current = 0;
    quietFrames.current = 0;
    stopInputWatch.current?.();
    stopInputWatch.current = null;
  };
  const noteScroll = useMemo(
    () =>
      pageReturn === null || state.path === null
        ? null
        : {
            read: () => {
              const { key, stamp } = scrollSlot.current;
              if (key === null || askedInto.current === state.path || threadWantedIn(state.path)) return 0;
              return (pageReturn.scroll(key, stamp) ?? 0);
            },
            keep: (y: number) => {
              // While the restore is still held, a different offset is layout drift (scroll anchoring), not the
              // reader's: put the kept offset back and never keep the drifted position. The hold ends only on a
              // genuine reader input event (or `release()`), so a late CodeMirror measurement cannot leave the page
              // at another line by arriving after a short quiet spell.
              // The app has no such events to hear. There, a page not yet tall enough for the offset moves off its top only
              // when something sends it: a heading, or the caret over the keyboard. That ends the hold too.
              if (y > 0 && scrollNodeOf(scroller) === null && lastHeight.current < pending.current + measuredViewport.current) pending.current = 0;
              if (pending.current > 0 && Math.abs(y - pending.current) > 1) {
                scroller.current?.scrollTo({ y: pending.current, animated: false });
                return;
              }
              const { key, stamp } = scrollSlot.current;
              if (key !== null) pageReturn.keepScroll(key, y, stamp);
            },
            release: () => {
              pending.current = 0;
              cancelSettle();
            },
          },
    // Refs and the scroller ref are stable; the scroller is read only by the settle watcher.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pageReturn, state.path],
  );
  useEffect(() => {
    cancelSettle();
    if (pageReturn === null || noteScroll === null || state.path === null) {
      armed.current = null;
      pending.current = 0;
      lastHeight.current = 0;
      return;
    }
    // Read once for this note and memory scope. A re-render that builds an equivalent handle must not re-arm a
    // pending restore: the next content measurement would scroll the reader again.
    const was = armed.current;
    if (was !== null && was.pageReturn === pageReturn && was.path === state.path) return;
    armed.current = { pageReturn, path: state.path };
    pending.current = noteScroll.read();
    askedInto.current = null;
    lastHeight.current = 0;
  }, [pageReturn, noteScroll, state.path]);
  // A comment asked for in the note already open: the page goes to it, and nothing pulls it back.
  const heardAsks = useRef(asks);
  useEffect(() => {
    if (heardAsks.current === asks) return;
    heardAsks.current = asks;
    askedInto.current = null;
    noteScroll?.release();
  }, [asks, noteScroll]);
  useEffect(() => cancelSettle, []);
  const restore = useMemo(() => {
    if (!compact || noteScroll === null) return { onNoteHeight: null, onNoteViewport: null };
    const watchInput = () => {
      // A genuine reader scroll on web must end the hold: react-native-web forwards no drag props, so listen on the
      // scroller node itself for the browser's own input events rather than fighting a person who starts scrolling.
      // Keyboard input counts too, and so does a press outside the scroller: the note menu's headings move the page.
      const first = scrollNodeOf(scroller);
      if (first !== null && typeof first.addEventListener === "function" && stopInputWatch.current === null) {
        const releaseHold = () => {
          pending.current = 0;
          if (settleFrame.current !== 0 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(settleFrame.current);
          settleFrame.current = 0;
          quietFrames.current = 0;
          stopInputWatch.current?.();
          stopInputWatch.current = null;
        };
        const kinds = ["wheel", "touchstart", "pointerdown"];
        for (const kind of kinds) first.addEventListener(kind, releaseHold, { passive: true });
        const page = typeof document === "undefined" ? null : document;
        const anywhere = ["keydown", "touchstart", "pointerdown"];
        for (const kind of anywhere) page?.addEventListener(kind, releaseHold, { passive: true });
        stopInputWatch.current = () => {
          if (typeof first.removeEventListener === "function") for (const kind of kinds) first.removeEventListener(kind, releaseHold);
          for (const kind of anywhere) page?.removeEventListener(kind, releaseHold);
        };
      }
    };
    const watchSettled = () => {
      // Without a frame clock (jsdom), there is nothing to watch: the restore is one call, as before.
      if (typeof requestAnimationFrame !== "function") {
        pending.current = 0;
        return;
      }
      if (settleFrame.current !== 0 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(settleFrame.current);
      quietFrames.current = 0;
      let lastScrollHeight = scrollNodeOf(scroller)?.scrollHeight ?? -1;
      const tick = () => {
        settleFrame.current = 0;
        const y = pending.current;
        if (y <= 0) {
          stopInputWatch.current?.();
          stopInputWatch.current = null;
          return;
        }
        const node = scrollNodeOf(scroller);
        if (node !== null) {
          // Web: the page scroller can report its own height and offset. Hold the kept offset through scroll
          // anchoring while CodeMirror finishes measuring its lines. Stop polling after three quiet frames, but do
          // not release the hold: CodeMirror can pause for several frames between measuring passes and then grow the
          // height again, and the browser's scroll anchoring would drag the page off the kept offset (360 -> 602 in
          // the fixture). The hold stays until a genuine reader input event or a new content measurement restarts
          // the watch (`keep` and `attempt` both put the kept offset back).
          if (Math.abs(node.scrollTop - y) > 1) {
            scroller.current?.scrollTo({ y, animated: false });
            lastScrollHeight = node.scrollHeight;
            quietFrames.current = 0;
            settleFrame.current = requestAnimationFrame(tick);
            return;
          }
          if (node.scrollHeight === lastScrollHeight) quietFrames.current += 1;
          else {
            lastScrollHeight = node.scrollHeight;
            quietFrames.current = 0;
          }
          if (quietFrames.current >= 3) return;
          settleFrame.current = requestAnimationFrame(tick);
          return;
        }
        // Native and tests without a DOM scroller node: content-size measurements call `onNoteHeight`, which restarts
        // this watch; there is no scroll anchoring to outlast, so three quiet frames end the restore.
        quietFrames.current += 1;
        if (quietFrames.current >= 3) {
          pending.current = 0;
          stopInputWatch.current?.();
          stopInputWatch.current = null;
          return;
        }
        settleFrame.current = requestAnimationFrame(tick);
      };
      settleFrame.current = requestAnimationFrame(tick);
    };
    const attempt = (height: number) => {
      lastHeight.current = height;
      const y = pending.current;
      // Listened for even while the offset can't be reached: a page that came back shorter never gets there, and the
      // reader must still be able to scroll it.
      if (y > 0 && typeof requestAnimationFrame === "function") watchInput();
      // Reachable means there is at least `y` of scroll range at the scroller's own height, not merely that the
      // document is taller than `y`: while the guest reports its height estimate (or CodeMirror is still measuring)
      // the scroller clamps to 0.
      if (y <= 0 || measuredViewport.current <= 0 || height < y + measuredViewport.current) return;
      // The document is still measuring its lines after a return: put the kept offset back and watch the scroller.
      // While the reader has not touched the page the hold outlasts late measuring passes, so scroll anchoring cannot
      // leave the reader at another line; once the reader scrolls (or `release()` is called) a later height change
      // does not pull the reader back.
      quietFrames.current = 0;
      scroller.current?.scrollTo({ y, animated: false });
      watchSettled();
    };
    return {
      onNoteHeight: attempt,
      onNoteViewport: (height: number) => {
        measuredViewport.current = Math.max(0, height);
        if (measuredViewport.current > 0 && lastHeight.current > 0) attempt(lastHeight.current);
      },
    };
  }, [compact, noteScroll, scroller]);
  return { noteScroll, onNoteHeight: restore.onNoteHeight, onNoteViewport: restore.onNoteViewport };
}
