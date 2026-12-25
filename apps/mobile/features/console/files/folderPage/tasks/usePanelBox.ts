import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { Platform, useWindowDimensions, type View } from "react-native";
import { densityFor } from "../../../../app/frame";
import { mayTake, takePress } from "../../../../design/components/menuPress";

/** A finger that has moved further than this is dragging, not tapping. */
const TAP_SLOP = 15;
/** A finger landing this soon after the page moved is stopping it. */
const SETTLE_MS = 100;

/**
 * On a phone's browser a tap outside an open box closes it, and does nothing
 * else, as it does for a menu: there is no Escape key to leave it with. A
 * computer has the key, and a press there goes where it was aimed.
 *
 * A menu closes as the finger lands. This box holds words somebody has typed,
 * so it waits for the finger to lift: a scroll leaves the box and its words.
 */
export function usePressAway(box: RefObject<View | null>, onAway: () => void): void {
  const away = useRef(onAway);
  away.current = onAway;
  const phone = densityFor(useWindowDimensions().width) === "compact";
  useEffect(() => {
    if (Platform.OS !== "web" || !phone) return;
    let tap: { x: number; y: number } | null = null;
    let moved = -Infinity;
    const onDown = (event: PointerEvent) => {
      // A second finger makes it a pinch.
      const alone = tap === null;
      tap = null;
      const at = box.current as unknown as HTMLElement | null;
      if (at === null || !(event.target instanceof Node) || at.contains(event.target)) return;
      if (!alone || !mayTake(event) || event.timeStamp - moved < SETTLE_MS) return;
      takePress(event, true);
      tap = { x: event.clientX, y: event.clientY };
    };
    const onUp = (event: PointerEvent) => {
      const from = tap;
      tap = null;
      if (from !== null && Math.hypot(event.clientX - from.x, event.clientY - from.y) <= TAP_SLOP) away.current();
    };
    const onCancel = () => {
      tap = null;
    };
    const onScroll = (event: Event) => {
      tap = null;
      moved = event.timeStamp;
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [box, phone]);
}

/**
 * Where the focus goes when a box that had it closes: the first of `openers`
 * (test ids, so a control the choice has just drawn counts) that is there.
 * Focus somebody has already put elsewhere is left alone.
 */
export function useFocusBack(open: string | null, openers: Readonly<Record<string, readonly string[]>>): void {
  const was = useRef(open);
  useLayoutEffect(() => {
    const closed = was.current;
    was.current = open;
    if (Platform.OS !== "web" || closed === null || open !== null) return;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    for (const id of openers[closed] ?? []) {
      const control = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      control?.focus({ preventScroll: true });
      // One that isn't there, or can't take it (a control kept out of sight), passes it on.
      if (control !== null && document.activeElement === control) return;
    }
  });
}
