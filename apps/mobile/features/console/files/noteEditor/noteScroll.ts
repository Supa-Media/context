/**
 * Where this note's scroller was in this session, kept in memory across a switch to Mail (SUPA-527): read back only
 * while the note is still the text it was read on (`pageReturnMemory.ts` drops a stale offset), and put back once the
 * document is tall enough for it — on a phone by the page scroller's first content measurement, and on the web by the
 * editor itself (`liveEditorWeb/editorScroll.ts`).
 */

import { useEffect, useMemo, useRef } from "react";
import type { ScrollView } from "react-native";
import type { PageReturn } from "../../pageReturnMemory";
import type { EditorState } from "../editor";

export function useNoteScroll(
  pageReturn: PageReturn | null,
  state: EditorState,
  scroller: { current: ScrollView | null },
  compact: boolean,
  viewportHeight = 0,
): {
  noteScroll: { read(): number; keep(y: number): void; release?(): void } | null;
  onNoteHeight: ((height: number) => void) | null;
} {
  const scrollSlot = useRef({ key: null as string | null, stamp: "" });
  scrollSlot.current = {
    key: state.path === null ? null : `note:${state.path}`,
    stamp: `${state.etag ?? "new"}\u001f${state.baseline.length}`,
  };
  const pending = useRef(0);
  const armed = useRef<{ pageReturn: PageReturn; path: string } | null>(null);
  /** The frame checking whether the document has stopped measuring, and how many quiet frames it has held. */
  const settleFrame = useRef(0);
  const quietFrames = useRef(0);
  const cancelSettle = () => {
    if (settleFrame.current !== 0 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(settleFrame.current);
    settleFrame.current = 0;
    quietFrames.current = 0;
  };
  const noteScroll = useMemo(
    () =>
      pageReturn === null || state.path === null
        ? null
        : {
            read: () => {
              const { key, stamp } = scrollSlot.current;
              return key === null ? 0 : (pageReturn.scroll(key, stamp) ?? 0);
            },
            keep: (y: number) => {
              // While the restore is still settling, a different offset is layout drift (scroll anchoring), not the
              // reader's: the watcher below puts the kept offset back; never keep the drifted position.
              if (pending.current > 0 && Math.abs(y - pending.current) > 1) return;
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
      return;
    }
    // Read once for this note and memory scope. A re-render that builds an equivalent handle must not re-arm a
    // pending restore: the next content measurement would scroll the reader again.
    const was = armed.current;
    if (was !== null && was.pageReturn === pageReturn && was.path === state.path) return;
    armed.current = { pageReturn, path: state.path };
    pending.current = noteScroll.read();
  }, [pageReturn, noteScroll, state.path]);
  useEffect(() => cancelSettle, []);
  const onNoteHeight = useMemo(() => {
    if (!compact || noteScroll === null) return null;
    const scrollNode = (): { scrollTop: number; scrollHeight: number } | null => {
      const holder = scroller.current as unknown as { getScrollableNode?: () => { scrollTop: number; scrollHeight: number } | null } | null;
      if (holder !== null && typeof holder?.getScrollableNode === "function") return holder.getScrollableNode();
      return null;
    };
    const watchSettled = () => {
      // Without a frame clock (jsdom), there is nothing to watch: the restore is one call, as before.
      if (typeof requestAnimationFrame !== "function") {
        pending.current = 0;
        return;
      }
      if (settleFrame.current !== 0 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(settleFrame.current);
      quietFrames.current = 0;
      let lastHeight = scrollNode()?.scrollHeight ?? -1;
      const tick = () => {
        settleFrame.current = 0;
        const y = pending.current;
        if (y <= 0) return;
        const node = scrollNode();
        if (node !== null) {
          // Web: the page scroller can report its own height and offset. Hold the kept offset through scroll
          // anchoring while CodeMirror finishes measuring its lines, and only let go once the scroller is at the
          // offset and the height has held still for three frames.
          if (Math.abs(node.scrollTop - y) > 1) {
            scroller.current?.scrollTo({ y, animated: false });
            lastHeight = node.scrollHeight;
            quietFrames.current = 0;
            settleFrame.current = requestAnimationFrame(tick);
            return;
          }
          if (node.scrollHeight === lastHeight) quietFrames.current += 1;
          else {
            lastHeight = node.scrollHeight;
            quietFrames.current = 0;
          }
        } else {
          // Native and tests: content-size measurements call `onNoteHeight`, which restarts this watch.
          quietFrames.current += 1;
        }
        if (quietFrames.current >= 3) {
          pending.current = 0;
          return;
        }
        settleFrame.current = requestAnimationFrame(tick);
      };
      settleFrame.current = requestAnimationFrame(tick);
    };
    return (height: number) => {
      const y = pending.current;
      // Reachable means there is at least `y` of scroll range, not merely that the document is taller than `y`:
      // while the guest reports its height estimate (or CodeMirror is still measuring) the scroller clamps to 0.
      if (y <= 0 || height < y + Math.max(0, viewportHeight)) return;
      // The document is still measuring its lines after a return: put the kept offset back and watch the scroller
      // until the layout is quiet, so scroll anchoring cannot leave the reader at another line. Once settled, a
      // later height change does not pull the reader back.
      quietFrames.current = 0;
      scroller.current?.scrollTo({ y, animated: false });
      watchSettled();
    };
  }, [compact, noteScroll, scroller, viewportHeight]);
  return { noteScroll, onNoteHeight };
}
