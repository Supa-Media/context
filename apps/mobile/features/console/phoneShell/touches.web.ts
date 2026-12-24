import type { View } from "react-native";
import { claimOf, follow } from "./drag";

/** What is moved by a finger, and what happens when it lifts. Read at each touch, so it is never an old copy. */
export interface Followed {
  /** Whether a touch beginning here may become a swipe. */
  starts: (event: TouchEvent) => boolean;
  from: () => number;
  /** How far it may go, from where it was; two equal ends is nowhere. */
  range: (from: number, dx: number) => readonly [number, number];
  moved: (x: number) => void;
  /** Let go, at so many points a millisecond. */
  ended: (velocity: number) => void;
}

/**
 * Follows one finger across `node`, by the rules in `drag.ts`; returns how to stop.
 *
 * Touch events rather than pointer events, because only a cancelled `touchmove` keeps a browser from taking a sideways
 * drag for a scroll of its own once it has begun.
 */
export function followTouches(node: HTMLElement, { starts, from, range, moved, ended }: Followed): () => void {
  let drag: { id: number; x0: number; y0: number; from: number; range: readonly [number, number] | null; lastX: number; lastT: number; v: number } | null = null;

  const start = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (drag !== null || event.touches.length !== 1 || touch === undefined || !starts(event)) return;
    drag = { id: touch.identifier, x0: touch.clientX, y0: touch.clientY, from: from(), range: null, lastX: touch.clientX, lastT: event.timeStamp, v: 0 };
  };
  const move = (event: TouchEvent) => {
    if (drag === null) return;
    const { id } = drag;
    const touch = [...event.touches].find((each) => each.identifier === id);
    if (touch === undefined) return;
    let dx = touch.clientX - drag.x0;
    if (drag.range === null) {
      const claim = claimOf(dx, touch.clientY - drag.y0);
      if (claim === "wait") return;
      const reach = range(drag.from, dx);
      // A selection being dragged out is the text's, not the page's.
      if (claim === "scroll" || reach[0] === reach[1] || selecting()) {
        drag = null;
        return;
      }
      drag.range = reach;
      // From here, so the page starts under the finger and does not jump the distance it took to be sure.
      drag.x0 = touch.clientX;
      dx = 0;
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    event.preventDefault();
    const since = event.timeStamp - drag.lastT;
    if (since > 0) {
      drag.v = 0.7 * ((touch.clientX - drag.lastX) / since) + 0.3 * drag.v;
      drag.lastX = touch.clientX;
      drag.lastT = event.timeStamp;
    }
    moved(follow(drag.from, dx, drag.range));
  };
  const end = (event: TouchEvent) => {
    if (drag === null) return;
    const was = drag;
    if ([...event.touches].some((each) => each.identifier === was.id)) return;
    drag = null;
    if (was.range === null) return;
    // The lift after a swipe is not a press on whatever it ended over.
    if (event.cancelable) event.preventDefault();
    ended(event.type === "touchcancel" ? 0 : was.v);
  };
  node.addEventListener("touchstart", start, { passive: true });
  node.addEventListener("touchmove", move, { passive: false });
  node.addEventListener("touchend", end, { passive: false });
  node.addEventListener("touchcancel", end);
  return () => {
    node.removeEventListener("touchstart", start);
    node.removeEventListener("touchmove", move);
    node.removeEventListener("touchend", end);
    node.removeEventListener("touchcancel", end);
  };
}

/** Whether a sideways drag begun here is somebody else's: the text's while they write, or a wide table's own. */
export function leaveAlone(target: EventTarget | null, until: HTMLElement): boolean {
  const at = document.activeElement as HTMLElement | null;
  if (at !== null && (at.isContentEditable || at.tagName === "INPUT" || at.tagName === "TEXTAREA")) return true;
  for (let node = target as HTMLElement | null; node !== null && node !== until; node = node.parentElement) {
    if (node.scrollWidth <= node.clientWidth + 1) continue;
    const flow = getComputedStyle(node).overflowX;
    if (flow === "auto" || flow === "scroll") return true;
  }
  return false;
}

function selecting(): boolean {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed;
}

/** Out of reach of the keyboard and a screen reader; react-native-web passes `inert` through. */
export const INERT = { inert: true } as unknown as { pointerEvents?: undefined };

export function element(ref: { current: View | null }): HTMLElement | null {
  return ref.current as unknown as HTMLElement | null;
}
