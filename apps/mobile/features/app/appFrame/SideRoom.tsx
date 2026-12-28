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
 * Only opening and closing ease. A width being dragged follows the pointer, and a page drawn without the panel at all
 * (`inPage`) takes it away, and gives it back, at once: that is a change of page, not a panel making room.
 */
export function SideRoom({
  open,
  width,
  closedWidth = 0,
  closed,
  inPage,
  onLeftFocused,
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
  /** Whether the page on screen has this panel, open or not. Left out, every opening and closing eases. */
  inPage?: boolean;
  /** The panel went with its page while the keyboard was in it. */
  onLeftFocused?: () => void;
  edge: "left" | "right";
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
} & Omit<ViewProps, "children" | "style">) {
  const reduced = useSharedReducedMotion();
  const [was, setWas] = useState(open);
  const [moving, setMoving] = useState(false);
  const [had, setHad] = useState(inPage);
  const arriving = useArriving(inPage);
  // Told in the render that carries the change, so the width that changes with it is the one that eases.
  if (was !== open) {
    setWas(open);
    setMoving(Platform.OS === "web" && !reduced && !arriving.current);
  }
  // Last, so a slide still running from a press before the page changed ends with it.
  if (had !== inPage) {
    setHad(inPage);
    setMoving(false);
  }
  // A panel that was not in the page is first drawn at its closed width and then opened.
  const [wide, setWide] = useState(open);
  const box = useRef<View>(null);
  // Asked while the panel is still in the document: once it has gone, so has the focus.
  const focused = useRef(false);
  if (inPage === false && had === true) focused.current = focused.current || holdsFocus(box.current);
  useLayoutEffect(() => {
    if (inPage === false && focused.current) onLeftFocused?.();
    focused.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once a page change
  }, [inPage]);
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

/**
 * Whether the page has only just changed to one with the panel, or without: until it has been drawn, a panel its page
 * folds (a task's, beside it) is folded with it rather than shown and slid away.
 */
function useArriving(inPage: boolean | undefined) {
  const arriving = useRef(false);
  const was = useRef(inPage);
  if (was.current !== inPage) {
    was.current = inPage;
    arriving.current = true;
  }
  useEffect(() => {
    if (!arriving.current || typeof requestAnimationFrame !== "function") return void (arriving.current = false);
    const frame = requestAnimationFrame(() => (arriving.current = false));
    return () => cancelAnimationFrame(frame);
  }, [inPage]);
  return arriving;
}

function holdsFocus(view: View | null): boolean {
  const node = view as unknown as HTMLElement | null;
  return typeof document !== "undefined" && typeof node?.contains === "function" && document.activeElement !== null && node.contains(document.activeElement);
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
export function CardTop({ open, sideWidth, inPage, children, ...rest }: { open: boolean; /** Where the card starts beside an open panel. */ sideWidth: number; /** As `SideRoom`'s. */ inPage?: boolean } & ViewProps) {
  const reduced = useSharedReducedMotion();
  const card = useRef<View>(null);
  const arriving = useArriving(inPage);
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
    if (reduced || arriving.current || rested === null || typeof node.animate !== "function") return;
    running.current = node.animate([{ marginLeft: `${rested + (seen - left) - left}px` }, { marginLeft: "0px" }], { duration: motion.layoutMs, easing: motion.ease });
  }, [open, inPage, reduced, arriving]);
  return (
    <View ref={card} {...rest}>
      {children}
    </View>
  );
}
