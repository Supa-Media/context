import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Platform, type View } from "react-native";

/**
 * How wide the document column is, so what is drawn over it (a note's name,
 * the Properties row) can start where the note's first character does.
 *
 * `onLayout` on the column keeps it right as a tree is dragged or the window
 * resized, and it is the only source on native. On the web it is not enough
 * for the first frame: it answers from a `ResizeObserver`, which is after the
 * paint, and this state starts again with every note because the editor is
 * keyed by the note's path. So every note opened drew its name once at the
 * plain gutter, the far left of a wide pane, and then moved it into the
 * column a frame later (seen in a recording, 2026-12-24).
 *
 * The layout effect reads the column's box before that first paint, the same
 * reason `useDeclaredView` gives for the only other one in this app. `0`
 * still means "not measured", which `noteGutterFor` floors to the plain
 * gutter: the answer for a phone, and for the native first frame.
 */
export function useDocWidth(compact: boolean): {
  docWidth: number;
  setDocWidth: (width: number) => void;
  docRef: RefObject<View | null>;
} {
  const [docWidth, setDocWidth] = useState(0);
  const docRef = useRef<View | null>(null);
  useLayoutEffect(() => {
    if (compact || Platform.OS !== "web") return;
    const width = measuredWidth(docRef.current);
    if (width > 0) setDocWidth(width);
  }, [compact]);
  return { docWidth, setDocWidth, docRef };
}

/** The box of a mounted web element, or `0` for anything that has none to give. */
export function measuredWidth(node: unknown): number {
  const rect = (node as { getBoundingClientRect?: () => { width: number } } | null)?.getBoundingClientRect?.();
  return rect !== undefined && Number.isFinite(rect.width) ? rect.width : 0;
}
