import { useRef, type RefObject } from "react";
import type { View } from "react-native";
import type { Anchor } from "./popoverPlacement";

/**
 * Where a menu opens from: the rect of the button that was pressed.
 *
 * `measure` reads that rect in window coordinates when the menu is asked for,
 * so the menu hangs from the button, not from wherever the pointer happened to
 * be. A caller that has an event instead of a ref uses `anchorFromEvent`.
 */
export function useMenuAnchor(): {
  ref: RefObject<View | null>;
  measure: (done: (anchor: Anchor) => void) => void;
} {
  const ref = useRef<View | null>(null);
  return {
    ref,
    measure: (done) => measureAnchor(ref.current, done),
  };
}

/**
 * Read a button's window rect and hand it to `done`. On the web the button is
 * a DOM element, so its rect is read now and the menu opens in the same frame
 * as the press; `measureInWindow` there answers a tick later, which is a
 * visible lag. Native measures as React Native does.
 */
export function measureAnchor(node: unknown, done: (anchor: Anchor) => void): void {
  if (isMeasurable(node)) {
    const rect = node.getBoundingClientRect();
    done({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    return;
  }
  (node as View | null)?.measureInWindow((x, y, width, height) => done({ x, y, width, height }));
}

interface Measurable {
  getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
}

function isMeasurable(node: unknown): node is Measurable {
  return (
    typeof node === "object" &&
    node !== null &&
    typeof (node as Partial<Measurable>).getBoundingClientRect === "function"
  );
}

/**
 * The anchor for a menu opened by an event: the element the event was on, if
 * it is a web element (its rect), otherwise the pointer's point. Undefined when
 * the event carries neither.
 */
export function anchorFromEvent(event: unknown): Anchor | undefined {
  if (typeof event !== "object" || event === null) return undefined;
  const source = event as {
    currentTarget?: unknown;
    nativeEvent?: { currentTarget?: unknown; target?: unknown };
    pageX?: unknown;
    pageY?: unknown;
  };
  for (const node of [source.currentTarget, source.nativeEvent?.currentTarget, source.nativeEvent?.target]) {
    if (isMeasurable(node)) {
      const rect = node.getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    }
  }
  if (typeof source.pageX === "number" && typeof source.pageY === "number") {
    return { x: source.pageX, y: source.pageY };
  }
  return undefined;
}
