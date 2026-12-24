import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Platform, View, type StyleProp, type ViewProps, type ViewStyle } from "react-native";
import { useSharedReducedMotion } from "../../design/components/Reveal";
import { motion } from "../../design/tokens";

/** Whether the side panel around this is closing: what it shows stays until its room has gone. */
const Closing = createContext(false);
export const useSideClosing = (): boolean => useContext(Closing);

/**
 * The room a side panel takes beside the page, making and closing it at the middle speed in a browser (UI guide,
 * section 6). What is in it holds its own width, against the window's `edge`, so nothing in the panel is squeezed or
 * wrapped again on the way: the page moves off it.
 *
 * Only opening and closing ease. A width being dragged follows the pointer.
 */
export function SideRoom({
  open,
  width,
  closedWidth = 0,
  closed,
  edge,
  children,
  style,
  testID,
  ...rest
}: {
  open: boolean;
  width: number;
  /** The room it keeps when it is closed: the right panel's rail, or what `closed` draws. */
  closedWidth?: number;
  /** Drawn in its place once it has closed, `null` for nothing. Left out, its own content stays (the rail). */
  closed?: ReactNode;
  edge: "left" | "right";
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
} & Omit<ViewProps, "children" | "style">) {
  const reduced = useSharedReducedMotion();
  const [was, setWas] = useState(open);
  const [moving, setMoving] = useState(false);
  // Told in the render that carries the change, so the width that changes with it is the one that eases.
  if (was !== open) {
    setWas(open);
    setMoving(Platform.OS === "web" && !reduced);
  }
  // A panel that was not in the page is first drawn at its closed width and then opened.
  const [wide, setWide] = useState(open);
  const box = useRef<View>(null);
  useEffect(() => {
    // Reading layout commits the closed frame, so there is a width to ease from.
    if (open) (box.current as unknown as HTMLElement | null)?.getBoundingClientRect?.();
    setWide(open);
  }, [open]);

  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => setMoving(false), motion.layoutMs);
    return () => clearTimeout(timer);
  }, [moving, open]);

  if (!open && !moving && closed !== undefined) return <>{closed}</>;
  const drawn = moving ? (wide ? width : closedWidth) : open ? width : closedWidth;
  return (
    <View ref={box} {...rest} testID={testID} style={[style, { width: drawn }, moving && MOVING]}>
      <View style={moving ? [FILL, edge === "left" ? { left: 0 } : { right: 0 }, { width }] : REST}>
        <Closing.Provider value={moving && !open}>{children}</Closing.Provider>
      </View>
    </View>
  );
}

const REST: ViewStyle = { flex: 1, minHeight: 0 };
const FILL: ViewStyle = { position: "absolute", top: 0, bottom: 0 };
const MOVING = {
  overflow: "hidden",
  transition: `width ${motion.layoutMs}ms ${motion.ease}`,
} as unknown as ViewStyle;

/**
 * The top of the page's card, whose left edge goes with the page under it as the panel beside it opens or closes. It is
 * already where it will rest: only the way there is played, and nothing of it is left behind.
 */
export function CardTop({ open, sideWidth, children, ...rest }: { open: boolean; /** Where the card starts beside an open panel. */ sideWidth: number } & ViewProps) {
  const reduced = useSharedReducedMotion();
  const card = useRef<View>(null);
  const was = useRef(open);
  const alone = useRef<number | null>(null);
  const running = useRef<Animation | null>(null);
  const width = useRef(sideWidth);
  width.current = sideWidth;
  useLayoutEffect(() => {
    const node = card.current as unknown as HTMLElement | null;
    if (typeof node?.getBoundingClientRect !== "function") return;
    // Turned round on the way, it carries on from where it was seen; only its resting place is remembered.
    const seen = node.getBoundingClientRect().left;
    running.current?.cancel();
    running.current = null;
    const left = node.getBoundingClientRect().left;
    const rested = open ? alone.current : width.current;
    if (!open) alone.current = left;
    if (was.current === open) return;
    was.current = open;
    if (reduced || rested === null || typeof node.animate !== "function") return;
    running.current = node.animate([{ marginLeft: `${rested + (seen - left) - left}px` }, { marginLeft: "0px" }], { duration: motion.layoutMs, easing: motion.ease });
  }, [open, reduced]);
  return (
    <View ref={card} {...rest}>
      {children}
    </View>
  );
}
