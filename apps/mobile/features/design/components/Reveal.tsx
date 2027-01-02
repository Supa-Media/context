import { useEffect, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { motion } from "../tokens/motion";

/**
 * Something that appears in the flow of a page, easing open and shut instead
 * of arriving in one frame.
 *
 * A row that mounts inside a column pushes everything under it down by its
 * full height at once. When the row arrives on its own — somebody joining the
 * note, a notice, an agent starting work — the reader sees the paragraph they
 * were reading leap away. This grows the room for it over `motion.layoutMs`
 * and fades the content in as it does, and runs the same thing backwards when
 * it leaves.
 *
 * **Leaving keeps the last content on screen.** A caller writes
 * `<Reveal open={cond}>{cond ? <X/> : null}</Reveal>` without thinking about
 * exits: the children it last rendered while open stay drawn while the space
 * closes, and only then is the subtree unmounted. When closed there is no
 * element at all, so a closed Reveal costs its parent nothing — no gap, no
 * zero-height child in a `gap:` column.
 *
 * **Web** eases `grid-template-rows` from `0fr` to `1fr`, the one way CSS can
 * transition to an unknown height without measuring it — the content can go on
 * changing size while open and the layout follows it natively. The clip is
 * only there while moving, so a focus ring or shadow inside is not cut off at
 * rest.
 *
 * **Native** measures what is inside as it arrives and eases the box to that
 * height on the same curve (`LayoutAnimation`, which did this before, cannot
 * take the curve, and left without closing). A row at rest costs a plain box.
 *
 * Reduced motion skips all of it: the content is simply there or not.
 */
export function Reveal({
  open,
  children,
  appear = false,
  waits = 0,
  slides = false,
  style,
  testID,
}: {
  open: boolean;
  children?: ReactNode;
  /**
   * How long it stands before it closes, in a browser, while something inside it finishes. It draws what it is given
   * now as it waits and closes, not what it last held open, or that something would never be seen.
   */
  waits?: number;
  /** Whether what is inside slides off to the right as its room closes, in a browser: a note being archived. */
  slides?: boolean;
  /**
   * Whether a Reveal that is already open on its first render eases in. Off by
   * default: a screen that loads with the row already there should not wobble
   * into place; the ease is for a change the reader watches happen.
   */
  appear?: boolean;
  /** Applied to the moving box — use it for margins, never for padding. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): JSX.Element | null {
  if (Platform.OS !== "web") return <NativeReveal open={open} appear={appear} style={style} testID={testID}>{children}</NativeReveal>;
  return <WebReveal open={open} appear={appear} waits={waits} slides={slides} style={style} testID={testID}>{children}</WebReveal>;
}

/**
 * `entering` draws collapsed, `opening` eases to full height still clipped,
 * `open` is at rest (unclipped), `leaving` eases back to nothing.
 */
type Phase = "closed" | "entering" | "opening" | "open" | "leaving";

function WebReveal({
  open,
  children,
  appear,
  waits,
  slides,
  style,
  testID,
}: {
  open: boolean;
  children?: ReactNode;
  appear: boolean;
  waits: number;
  slides: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): JSX.Element | null {
  const reduced = useSharedReducedMotion();
  const [phase, setPhase] = useState<Phase>(() => (open ? (appear ? "entering" : "open") : "closed"));
  const box = useRef<View>(null);

  // What to draw while the space closes: the last children rendered open.
  const last = useRef<ReactNode>(children);
  if (open) last.current = children;

  useEffect(() => {
    if (open) {
      if (phase === "closed") setPhase(reduced ? "open" : "entering");
      else if (phase === "leaving") setPhase("opening"); // turn around mid-close
      return;
    }
    if (phase !== "closed" && phase !== "leaving") setPhase(reduced ? "closed" : "leaving");
  }, [open, phase, reduced]);

  // Entering draws the collapsed box first, so there is a height to ease from:
  // reading layout commits that frame before the box is asked to open.
  useEffect(() => {
    if (phase !== "entering") return;
    (box.current as unknown as HTMLElement | null)?.getBoundingClientRect?.();
    setPhase("opening");
  }, [phase]);

  useEffect(() => {
    if (phase !== "leaving" && phase !== "opening") return;
    const timer = setTimeout(() => setPhase(phase === "leaving" ? "closed" : "open"), motion.layoutMs + (phase === "leaving" ? waits : 0));
    return () => clearTimeout(timer);
  }, [phase, waits]);

  if (phase === "closed") return null;
  const expanded = phase === "opening" || phase === "open";
  return (
    <View
      ref={box}
      testID={testID}
      aria-hidden={expanded ? undefined : true}
      style={[
        {
          display: "grid",
          gridTemplateRows: expanded ? "1fr" : "0fr",
          opacity: expanded ? 1 : 0,
          transition: reduced
            ? "none"
            : `grid-template-rows ${motion.layoutMs}ms ${motion.ease}, opacity ${motion.layoutMs}ms ${motion.ease}`,
          transitionDelay: `${expanded ? 0 : waits}ms`,
        } as unknown as ViewStyle,
        slides && phase === "leaving" && { overflow: "hidden" },
        style,
      ]}
    >
      <View
        style={[
          { minHeight: 0 },
          phase === "open" ? null : { overflow: "hidden" },
          slides && phase === "leaving" && !reduced
            ? ({ transform: "translateX(40%)", transition: `transform ${motion.layoutMs}ms ${motion.ease} ${waits}ms` } as unknown as ViewStyle)
            : null,
        ]}
      >
        {open || waits > 0 ? children : last.current}
      </View>
    </View>
  );
}

/** What is inside a box that is another height than it: as tall as it wants to be, from the top. */
export const AT_ITS_HEIGHT: ViewStyle = { position: "absolute", top: 0, left: 0, right: 0 };

function NativeReveal({
  open,
  appear,
  children,
  style,
  testID,
}: {
  open: boolean;
  appear: boolean;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): JSX.Element | null {
  const reduced = useSharedReducedMotion();
  // `entering` is drawn with no height until what is inside it has been measured.
  const [phase, setPhase] = useState<Phase>(() => (open ? (appear && !reduced ? "entering" : "open") : "closed"));
  const [height, setHeight] = useState(0);
  const measured = useRef(0);
  // How much of it is open. Made when it first moves: most rows never do.
  const room = useRef<Animated.Value | null>(null);
  const last = useRef<ReactNode>(children);
  if (open) last.current = children;

  // As it is drawn, so what changed is never on the screen for a frame before it moves.
  let now = phase;
  if (open && (phase === "closed" || phase === "leaving")) now = reduced ? "open" : phase === "closed" ? "entering" : "opening";
  else if (!open && phase !== "closed" && phase !== "leaving") now = reduced ? "closed" : "leaving";
  if (now !== phase) {
    if (now === "leaving" && phase === "open") setHeight(measured.current);
    setPhase(now);
  }
  if (now !== "open" && now !== "closed") room.current ??= new Animated.Value(now === "entering" ? 0 : 1);

  useEffect(() => {
    if (phase === "open" || phase === "closed") room.current = null;
    if ((phase !== "opening" && phase !== "leaving") || room.current === null) return undefined;
    const run = Animated.timing(room.current, {
      toValue: phase === "opening" ? 1 : 0,
      duration: motion.layoutMs,
      easing: Easing.bezier(...motion.easeBezier),
      // A height is not one the native driver takes.
      useNativeDriver: false,
    });
    run.start(({ finished }) => finished && setPhase(phase === "opening" ? "open" : "closed"));
    return () => run.stop();
  }, [phase]);

  if (now === "closed") return null;
  const moving = now === "open" ? null : room.current;
  return (
    <Animated.View
      testID={testID}
      style={[moving && { overflow: "hidden", opacity: moving, height: moving.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) }, style]}
    >
      <View
        // Out of the flow while it moves: in it, iOS lays what is inside out no taller than the box, which starts at 0.
        style={moving && AT_ITS_HEIGHT}
        onLayout={({ nativeEvent }) => {
          measured.current = nativeEvent.layout.height;
          if (now !== "entering") return;
          setHeight(measured.current);
          setPhase("opening");
        }}
      >
        {open ? children : last.current}
      </View>
    </Animated.View>
  );
}

/*
  Reduced motion, read once for every Reveal on the screen.

  `useReducedMotion` subscribes per caller, which is right for a toast and
  wrong here: every row of the file tree is wrapped in a Reveal, and a tree of
  five hundred notes would hold five hundred media-query listeners to learn one
  fact. Same answer and the same "assume reduced until known" start, one
  subscription.

  A browser can be asked and answers at once, so there the first frame already
  knows. Assuming reduced for that one frame drew a page in place and then
  sent it back to arrive (the design review of Dec 24, 2026).
*/
let reducedMotion: boolean | null = null;
let reducedMotionStarted = false;
const reducedMotionListeners = new Set<() => void>();

function setReducedMotion(value: boolean) {
  if (value === reducedMotion) return;
  reducedMotion = value;
  for (const listener of reducedMotionListeners) listener();
}

function subscribeReducedMotion(listener: () => void): () => void {
  reducedMotionListeners.add(listener);
  if (!reducedMotionStarted) {
    reducedMotionStarted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReducedMotion)
      .catch(() => setReducedMotion(false));
    // May be `undefined` on a host that stubs the API; see `useReducedMotion`.
    AccessibilityInfo.addEventListener?.("reduceMotionChanged", setReducedMotion);
  }
  return () => reducedMotionListeners.delete(listener);
}

function reducedMotionNow(): boolean {
  if (reducedMotion === null) {
    const asks = Platform.OS === "web" && typeof window !== "undefined" && typeof window.matchMedia === "function";
    reducedMotion = asks ? window.matchMedia("(prefers-reduced-motion: reduce)").matches : true;
  }
  return reducedMotion;
}

export function useSharedReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, reducedMotionNow, () => true);
}
