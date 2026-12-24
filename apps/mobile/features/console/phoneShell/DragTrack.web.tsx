import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions, type ViewStyle } from "react-native";
import { motion } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { useReducedMotion } from "../../design/useReducedMotion";
import { FILES_SHARE, rangeOf, settle, TOOLS_SHARE } from "./drag";
import type { DragTrackProps, Side } from "./dragTrackContract";
import { element, followTouches, INERT, leaveAlone } from "./touches.web";

/**
 * The browser's half of the swipe. The finger's moves are written straight onto the elements, never through a render:
 * what is dragged is already drawn, so a frame costs one transform however long the note or the file tree is.
 */
export function DragTrack({ side, onSide, left, right, canLeft, canRight, children }: DragTrackProps) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const leftWidth = Math.round(width * FILES_SHARE);
  const rightWidth = Math.round(width * TOOLS_SHARE);
  const root = useRef<View | null>(null);
  const track = useRef<View | null>(null);
  const scrim = useRef<View | null>(null);
  const files = useRef<View | null>(null);
  const tools = useRef<View | null>(null);
  const x = useRef(0);

  const resting = side === "left" && canLeft ? leftWidth : side === "right" && canRight ? -rightWidth : 0;

  const place = useCallback(
    (at: number, glide: boolean) => {
      x.current = at;
      const ease = glide && !reduced ? `${motion.layoutMs}ms ${motion.ease}` : "";
      const moved = element(track);
      const shade = element(scrim);
      if (moved === null || shade === null) return;
      moved.style.transition = ease === "" ? "" : `transform ${ease}`;
      // No transform at rest: one would make the page the frame of reference for anything fixed inside it.
      moved.style.transform = at === 0 && ease === "" ? "" : `translate3d(${at}px,0,0)`;
      shade.style.transition = ease === "" ? "" : `opacity ${ease}`;
      shade.style.opacity = String(Math.min(1, Math.abs(at) / (at < 0 ? rightWidth : leftWidth)));
      shade.style.pointerEvents = at === 0 ? "none" : "auto";
      show(element(files), at > 0 || (glide && ease !== ""));
      show(element(tools), at < 0 || (glide && ease !== ""));
    },
    [leftWidth, rightWidth, reduced],
  );

  // Where the page rests, from whoever moved it: a key, a chosen note, or the finger just lifted.
  const settled = useRef(false);
  useLayoutEffect(() => {
    place(resting, settled.current && x.current !== resting);
    settled.current = true;
    if (resting !== 0) return;
    const rest = setTimeout(() => {
      if (x.current === 0) place(0, false);
    }, motion.crossMs);
    return () => clearTimeout(rest);
  }, [resting, place]);

  const now = useRef({ resting, leftWidth, rightWidth, onSide, place, canLeft, canRight });
  now.current = { resting, leftWidth, rightWidth, onSide, place, canLeft, canRight };

  useEffect(() => {
    const node = element(root);
    if (node === null) return;
    return followTouches(node, {
      starts: (event) => x.current !== 0 || !leaveAlone(event.target, node),
      from: () => now.current.resting,
      range: (from, dx) => rangeOf(from, dx, now.current.canLeft ? now.current.leftWidth : 0, now.current.canRight ? now.current.rightWidth : 0),
      moved: (at) => now.current.place(at, false),
      ended: (velocity) => {
        const { leftWidth: lw, rightWidth: rw, resting: was } = now.current;
        const to = settle(x.current, velocity, lw, rw);
        now.current.place(to, true);
        if (to !== was) now.current.onSide(to > 0 ? "left" : to < 0 ? "right" : "page");
      },
    });
  }, []);

  const covered = resting !== 0;
  const close = () => onSide("page" satisfies Side);
  return (
    <View ref={root} style={styles.root} testID="phone-track">
      <View ref={track} style={styles.track}>
        <View style={styles.page} {...(covered ? INERT : null)}>
          {children}
        </View>
        <View ref={scrim} style={styles.scrim}>
          <Pressable style={styles.fill} onPress={close} accessibilityRole="button" accessibilityLabel="Back to the page" testID="phone-scrim" {...(covered ? null : INERT)} />
        </View>
        <View ref={files} style={[styles.drawer, { width: leftWidth, left: -leftWidth }]} {...(side === "left" ? null : INERT)} testID="phone-files">
          {left}
        </View>
        <View ref={tools} style={[styles.drawer, { width: rightWidth, right: -rightWidth }]} {...(side === "right" ? null : INERT)} testID="phone-tools">
          {right}
        </View>
      </View>
    </View>
  );
}

/** A closed drawer stays laid out, so opening it draws nothing new; it is only not painted. */
function show(node: HTMLElement | null, on: boolean): void {
  if (node !== null) node.style.visibility = on ? "visible" : "hidden";
}

const CLIP = { overflow: "clip" } as unknown as ViewStyle;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, minHeight: 0, ...CLIP },
    track: { flex: 1, minHeight: 0 },
    page: { flex: 1, minHeight: 0 },
    fill: { flex: 1 },
    // Whether it takes a press is written by `place`, on the element: a rule here would be `!important` and win.
    scrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim, opacity: 0 },
    drawer: { position: "absolute", top: 0, bottom: 0, backgroundColor: colors.surface2 },
  });
