import { forwardRef, useCallback, useRef, useState } from "react";
import {
  Platform,
  ScrollView,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
  type ViewStyle,
} from "react-native";
import { maskImage } from "../css";

/**
 * The sideways scroller: one row that runs past the screen's edge (UI guide,
 * 4-layout-and-panels, call 4 A, picked by Sayo Dec 8, 2026).
 *
 * The row scrolls, keeps one line tall, and fades softly at whichever edge has
 * more beyond it, so "there is more" is said without a control. After the last
 * item there is room (`SIDE_SCROLL_ROOM`), so the last word never sits under
 * the fade. No scrollbar.
 *
 * Use it for chip rows, filter words, tab rows, folder rows and board
 * columns. Never wrap such a row onto a second line (call 4 B) or fold it
 * into a More (call 4 C).
 *
 * The fade is a CSS mask, alpha only, so it is the same in both themes and on
 * any surface. A mask has no React Native equivalent, so on iOS and Android
 * the row scrolls without the fade and keeps the room after its last item.
 */

/** How far each faded edge runs, in points. The guide's mock fades 32. */
export const SIDE_SCROLL_FADE = 32;

/** Room after the last item, so it can scroll clear of the fade. */
export const SIDE_SCROLL_ROOM = 24;

export type SideScrollEdges = { before: boolean; after: boolean };

/** The mask for a row with more beyond `before` (left) and/or `after` (right). Web only. */
export function sideScrollFade({ before, after }: SideScrollEdges, fade = SIDE_SCROLL_FADE): ViewStyle | null {
  if (Platform.OS !== "web" || !(before || after)) return null;
  // A mask reads only alpha, so the keyword `black` (fully opaque) is the whole of the colour.
  const mask = `linear-gradient(to right, ${before ? `transparent, black ${fade}px` : "black, black"}, ${
    after ? `black calc(100% - ${fade}px), transparent` : "black"
  })`;
  return maskImage(mask);
}

/** Which edges have more beyond them, from a scroll position. One point of slack for rounding. */
export function sideScrollEdges(offset: number, viewport: number, content: number): SideScrollEdges {
  if (viewport <= 0 || content <= 0) return { before: false, after: false };
  return { before: offset > 1, after: offset + viewport < content - 1 };
}

export type SideScrollProps = Omit<ScrollViewProps, "horizontal"> & {
  /** Fade width in points. Defaults to `SIDE_SCROLL_FADE`. */
  fade?: number;
  /** Room after the last item. Defaults to `SIDE_SCROLL_ROOM`; 0 for a row that brings its own. */
  room?: number;
};

export const SideScroll = forwardRef<ScrollView, SideScrollProps>(function SideScroll(
  {
    fade = SIDE_SCROLL_FADE,
    room = SIDE_SCROLL_ROOM,
    style,
    contentContainerStyle,
    onScroll,
    onLayout,
    onContentSizeChange,
    showsHorizontalScrollIndicator = false,
    scrollEventThrottle = 16,
    ...rest
  },
  ref,
) {
  const box = useRef({ offset: 0, viewport: 0, content: 0 });
  const [edges, setEdges] = useState<SideScrollEdges>({ before: false, after: false });

  const measure = useCallback(() => {
    const { offset, viewport, content } = box.current;
    const next = sideScrollEdges(offset, viewport, content);
    // Unchanged on most frames; a new object would re-render the whole row.
    setEdges((was) => (was.before === next.before && was.after === next.after ? was : next));
  }, []);

  return (
    <ScrollView
      ref={ref}
      {...rest}
      horizontal
      showsHorizontalScrollIndicator={showsHorizontalScrollIndicator}
      scrollEventThrottle={scrollEventThrottle}
      style={[style, sideScrollFade(edges, fade)]}
      contentContainerStyle={[contentContainerStyle, room ? { paddingRight: room } : null]}
      onLayout={(event: LayoutChangeEvent) => {
        box.current.viewport = event.nativeEvent.layout.width;
        measure();
        onLayout?.(event);
      }}
      onContentSizeChange={(width: number, height: number) => {
        box.current.content = width;
        measure();
        onContentSizeChange?.(width, height);
      }}
      onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        box.current = { offset: contentOffset.x, viewport: layoutMeasurement.width, content: contentSize.width };
        measure();
        onScroll?.(event);
      }}
    />
  );
});
