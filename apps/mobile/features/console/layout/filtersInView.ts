import { useEffect, useRef } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView } from "react-native";
import { SIDE_SCROLL_FADE } from "../../design/components/SideScroll";
import { useReducedMotion } from "../../design/useReducedMotion";

/** How much of a filter shows clear of the fade, for its first letters to be read. */
export const FILTER_PEEK = 40;

/** Where a filter sits along the row, before the row is moved. */
export interface FilterBox {
  left: number;
  width: number;
}

/**
 * How far along the row should rest so that `box` shows (SUPA-343): all of it
 * for the workspace somebody picked, its first letters for "All workspaces",
 * which says only that there are workspaces to pick. The row moves as little as
 * it can, and not at all when the filter shows already.
 */
export function restingOffset({ box, whole, offset, viewport, content }: { box: FilterBox; whole: boolean; offset: number; viewport: number; content: number }): number {
  if (viewport <= 0 || content <= viewport) return 0;
  const end = content - viewport;
  // Both ends of the row fade while there is more beyond them.
  const before = Math.min(end, Math.max(0, box.left - SIDE_SCROLL_FADE));
  const after = Math.min(end, Math.max(0, box.left + (whole ? box.width : Math.min(box.width, FILTER_PEEK)) + SIDE_SCROLL_FADE - viewport));
  // A name longer than the screen starts at its beginning.
  if (after >= before) return before;
  return Math.min(before, Math.max(after, offset));
}

/**
 * Keeps the workspace a phone's search is narrowed to in view, in its one row
 * of filters. `target` is the filter to show, `null` for none; `whole` when
 * somebody picked it; `query` the words typed. A row moved by hand stays where
 * it was put until the workspace or the words change.
 */
export function useFilterInView({ target, whole, query }: { target: string | null; whole: boolean; query: string }) {
  const row = useRef<ScrollView>(null);
  const reduced = useReducedMotion();
  const at = useRef({ offset: 0, viewport: 0, content: 0, group: 0, heading: null as number | null, byHand: false });
  const boxes = useRef(new Map<string, FilterBox>());

  const settle = (animated: boolean) => {
    const now = at.current;
    const box = target === null ? undefined : boxes.current.get(target);
    if (box === undefined || now.byHand) return;
    const x = restingOffset({ ...now, box: { left: now.group + box.left, width: box.width }, whole });
    if (Math.abs(x - (now.heading ?? now.offset)) < 1) return;
    now.heading = x;
    row.current?.scrollTo({ x, animated });
  };

  useEffect(() => {
    if (whole) at.current.byHand = false;
    settle(!reduced);
    // Only a new pick or new words bring the row back; `settle` reads the rest as it is.
  }, [target, whole, query]);

  return {
    row: {
      ref: row,
      onLayout: (event: LayoutChangeEvent) => {
        at.current.viewport = event.nativeEvent.layout.width;
        settle(false);
      },
      onContentSizeChange: (width: number) => {
        at.current.content = width;
        settle(false);
      },
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const now = at.current;
        now.offset = event.nativeEvent.contentOffset.x;
        if (now.heading === null) now.byHand = true;
        else if (Math.abs(now.offset - now.heading) < 1) now.heading = null;
      },
    },
    /** For the group the workspace filters sit in. */
    onGroupLayout: (event: LayoutChangeEvent) => {
      at.current.group = event.nativeEvent.layout.x;
      settle(false);
    },
    /** For each workspace filter in the group. */
    onFilterLayout: (key: string) => (event: LayoutChangeEvent) => {
      const { x, width } = event.nativeEvent.layout;
      boxes.current.set(key, { left: x, width });
      if (key === target) settle(false);
    },
  };
}
