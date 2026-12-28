import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions, type ViewStyle } from "react-native";
import { motion } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { useReducedMotion } from "../../design/useReducedMotion";
import { goesBack } from "./drag";
import type { PushedPageProps } from "./pushedPageContract";
import { element, followTouches, INERT, leaveAlone } from "./touches.web";

/**
 * A page pushed over a list on the phone: it comes in from the right, and a swipe right anywhere on it goes back, with
 * the list under it all along. As in `DragTrack`, the finger moves the element itself and never renders.
 */
export function PushedPage({ over, onBack, children }: PushedPageProps) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const root = useRef<View | null>(null);
  const page = useRef<View | null>(null);
  const shade = useRef<View | null>(null);
  const x = useRef(0);
  // The page that was on top, kept drawn until it is off the screen.
  const kept = useRef<ReactNode>(null);
  const [gone, setGone] = useState(true);
  if (over !== null) kept.current = over;
  const shown = over !== null;

  const place = useCallback(
    (at: number, glide: boolean) => {
      x.current = at;
      const ease = glide && !reduced ? `${motion.crossMs}ms ${motion.ease}` : "";
      const moved = element(page);
      const dim = element(shade);
      if (moved === null || dim === null) return;
      moved.style.transition = ease === "" ? "" : `transform ${ease}`;
      moved.style.transform = at === 0 && ease === "" ? "" : `translate3d(${at}px,0,0)`;
      dim.style.transition = ease === "" ? "" : `opacity ${ease}`;
      dim.style.opacity = String(1 - at / width);
    },
    [width, reduced],
  );

  const under = useRef<View | null>(null);
  /** What the keyboard was on when a page came over it. */
  const before = useRef<HTMLElement | null>(null);
  const had = useRef(shown);
  useLayoutEffect(() => {
    if (had.current === shown) return undefined;
    had.current = shown;
    const at = document.activeElement;
    const nowhere = at === null || at === document.body;
    // The page left behind is inert, and what was pressed there with it: the keyboard comes along, unless a field here has it.
    if (shown && (nowhere || element(under)?.contains(at) === true)) {
      before.current = nowhere ? null : (at as HTMLElement);
      element(page)?.querySelector<HTMLElement>(PRESSABLE)?.focus({ preventScroll: true });
    }
    if (shown || !(nowhere || element(page)?.contains(at) === true)) return undefined;
    const opener = before.current;
    before.current = null;
    if (opener?.isConnected === true) return opener.focus({ preventScroll: true });
    // What opened it has gone. The list may have a better place of its own (`useKeepsFocus`), and is given the time.
    const timer = setTimeout(() => {
      const now = document.activeElement;
      if (now === null || now === document.body || element(page)?.contains(now) === true) element(under)?.querySelector<HTMLElement>(PRESSABLE)?.focus({ preventScroll: true });
    }, 160);
    return () => clearTimeout(timer);
  }, [shown]);

  // What a page draws in place of what it had, once it has loaded or gone a step on, takes the pressed button with it.
  useEffect(() => {
    const node = shown ? element(page) : null;
    if (node === null) return undefined;
    let held: Element | null = node.contains(document.activeElement) ? document.activeElement : null;
    const hold = (event: FocusEvent) => void (held = event.target as Element);
    const watch = new MutationObserver(() => {
      const at = document.activeElement;
      if (held === null || held.isConnected || (at !== null && at !== document.body)) return;
      held = null;
      node.querySelector<HTMLElement>(PRESSABLE)?.focus({ preventScroll: true });
    });
    node.addEventListener("focusin", hold);
    watch.observe(node, { childList: true, subtree: true });
    return () => {
      node.removeEventListener("focusin", hold);
      watch.disconnect();
    };
  }, [shown]);

  const was = useRef(shown);
  useLayoutEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    setGone(false);
    if (shown) {
      // Laid out off the screen first, so there is somewhere to come from. One still leaving turns round where it is.
      if (x.current === 0) {
        place(width, false);
        // A call, where a read would do: the minifier drops a property nobody uses, and then the page is simply there.
        element(page)?.getBoundingClientRect();
      }
      place(0, true);
    } else place(width, true);
    const rest = setTimeout(
      () => {
        if (shown) return x.current === 0 ? place(0, false) : undefined;
        x.current = 0;
        kept.current = null;
        setGone(true);
      },
      reduced ? 0 : motion.crossMs,
    );
    return () => clearTimeout(rest);
  }, [shown, place, width, reduced]);

  const now = useRef({ shown, width, onBack, place });
  now.current = { shown, width, onBack, place };
  useEffect(() => {
    const node = element(root);
    if (node === null) return;
    return followTouches(node, {
      starts: (event) => now.current.shown && !leaveAlone(event.target, node),
      from: () => 0,
      range: (_, dx) => (dx > 0 ? [0, now.current.width] : [0, 0]),
      moved: (at) => now.current.place(at, false),
      ended: (velocity) => {
        const { width: whole, onBack: back } = now.current;
        if (!goesBack(x.current, velocity, whole)) return now.current.place(0, true);
        back();
        // Still a page on top once that has been drawn: it was one step of several, and this one takes its place.
        requestAnimationFrame(() => now.current.shown && now.current.place(0, true));
      },
    });
  }, []);

  const drawn = over ?? (gone ? null : kept.current);
  return (
    <View ref={root} style={styles.root}>
      <View ref={under} style={styles.fill} {...(shown ? INERT : null)}>
        {children}
      </View>
      {drawn === null ? null : (
        <>
          <View ref={shade} style={styles.shade} />
          <View ref={page} style={styles.page} {...(shown ? null : INERT)} testID="phone-pushed">
            {drawn}
          </View>
        </>
      )}
    </View>
  );
}

const PRESSABLE = "[role=button], button, a[href]";
const CLIP = { overflow: "clip" } as unknown as ViewStyle;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, minHeight: 0, ...CLIP },
    fill: { flex: 1, minHeight: 0 },
    shade: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim, pointerEvents: "none" },
    page: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.ground },
  });
