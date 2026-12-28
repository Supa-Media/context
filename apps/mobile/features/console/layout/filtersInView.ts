import { useEffect, useRef } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView, View } from "react-native";
import { SIDE_SCROLL_FADE } from "../../design/components/SideScroll";
import { useReducedMotion } from "../../design/useReducedMotion";

/** Where a filter sits along the row, before the row is moved. */
export interface FilterBox {
  left: number;
  width: number;
}

/**
 * How far along the row should rest so that all of `box`, the workspace
 * somebody picked, shows clear of the fades (SUPA-343). The row moves as little
 * as it can, and not at all when the filter shows already.
 */
export function restingOffset({ box, offset, viewport, content }: { box: FilterBox; offset: number; viewport: number; content: number }): number {
  if (viewport <= 0 || content <= viewport) return 0;
  const end = content - viewport;
  // Both ends of the row fade while there is more beyond them.
  const before = Math.min(end, Math.max(0, box.left - SIDE_SCROLL_FADE));
  const after = Math.min(end, Math.max(0, box.left + box.width + SIDE_SCROLL_FADE - viewport));
  // A name longer than the screen starts at its beginning.
  if (after >= before) return before;
  return Math.min(before, Math.max(after, offset));
}

/**
 * Keeps the workspace a phone's search is narrowed to in view, in its one row
 * of filters. `picked` is that workspace's key, `null` for none, which never
 * moves the row; `query` the words typed. A row moved by hand stays where it
 * was put until the workspace or the words change.
 *
 * The filter is measured each time the row may move, never remembered from its
 * `onLayout`: a browser calls that when a size changes and not when a place
 * does, and typing puts "All 13" in front of every workspace.
 */
export function useFilterInView({ picked, query }: { picked: string | null; query: string }) {
  const row = useRef<ScrollView>(null);
  const filter = useRef<View>(null);
  const reduced = useReducedMotion();
  const at = useRef({ offset: 0, viewport: 0, content: 0, heading: null as number | null, byHand: false });

  /** `asked` when the workspace or the words changed, so an earlier move that was cut short is made again. */
  const settle = ({ animated, asked }: { animated: boolean; asked: boolean }) => {
    // On every platform, and missing from React Native's own types.
    const inner = (row.current as unknown as { getInnerViewRef?: () => View | null } | null)?.getInnerViewRef?.();
    const measured = filter.current;
    if (!inner || !measured || at.current.byHand) return;
    measured.measureLayout(inner, (left, _top, width) => {
      const now = at.current;
      if (now.byHand || filter.current !== measured) return;
      const x = restingOffset({ ...now, box: { left, width } });
      if (now.heading === null ? Math.abs(x - now.offset) < 1 : !asked && Math.abs(x - now.heading) < 1) return;
      now.heading = x;
      row.current?.scrollTo({ x, animated });
    });
  };

  useEffect(() => {
    if (picked === null) return;
    at.current.byHand = false;
    settle({ animated: !reduced, asked: true });
    // Only a new pick or new words bring the row back; `settle` reads the rest as it is.
  }, [picked, query]);

  return {
    row: {
      ref: row,
      onLayout: (event: LayoutChangeEvent) => {
        at.current.viewport = event.nativeEvent.layout.width;
        settle({ animated: false, asked: false });
      },
      onContentSizeChange: (width: number) => {
        at.current.content = width;
        settle({ animated: false, asked: false });
      },
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const now = at.current;
        // The last place is told twice on the web, the second time once the row is still.
        const moved = Math.abs(event.nativeEvent.contentOffset.x - now.offset) >= 1;
        now.offset = event.nativeEvent.contentOffset.x;
        // A row that got shorter is pulled back by the browser, which is nobody's hand.
        const resized = Math.abs(event.nativeEvent.contentSize.width - now.content) > 1;
        if (now.heading === null) now.byHand ||= moved && !resized;
        else if (Math.abs(now.offset - now.heading) < 1) now.heading = null;
      },
    },
    /** For the picked workspace's own filter. */
    filter,
  };
}
