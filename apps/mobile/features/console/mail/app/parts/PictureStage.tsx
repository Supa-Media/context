/**
 * One picture in the viewer, fitted to the room, and what a hand does to it: a click or a double tap goes to its own
 * size and back, two fingers or the wheel go anywhere between, and a drag moves it once it is larger than the room.
 * Fitted, a finger's swipe goes to the picture before or after, and one down puts the viewer away.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Image, PanResponder, Platform, StyleSheet, View, type GestureResponderEvent } from "react-native";
import { useSharedReducedMotion } from "../../../../design/components/Reveal";
import { motion } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { Read } from "./usePicture";
import { FITTED, fitted, held, mostScale, on, pressScale, zoomed, type Point, type Size, type Stand } from "./zoom";

/** Less than this and the hand was still. */
const STILL_PX = 6;
/** This long between two taps makes them one. */
const DOUBLE_MS = 300;
const SWIPE_PX = 60;
const AWAY_PX = 90;

/** What the keyboard and the zoom key do to it. */
export interface StageKeys {
  by: (factor: number) => void;
  fit: () => void;
  /** Moves a larger one along by half the room; answers whether it was larger. */
  move: (x: number, y: number) => boolean;
  /** To its own size, or back to fitted. */
  press: () => void;
}

export function PictureStage({ read, name, onStep, onAway, onLarger, keys }: { read: Read; name: string; /** To the one before (-1) or after (1); answers whether there was one. */ onStep: (by: -1 | 1) => boolean; onAway: () => void; /** It became larger than fitted, or fitted again. */ onLarger: (larger: boolean) => void; keys: React.RefObject<StageKeys | null> }) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useSharedReducedMotion();
  const [room, setRoom] = useState<Size | null>(null);
  const [larger, setLarger] = useState(false);
  const box = useRef<View>(null);
  const moved = useRef({ scale: new Animated.Value(1), x: new Animated.Value(0), y: new Animated.Value(0) }).current;
  const fit = room === null ? null : read.size === null ? room : fitted(read.size, room);
  const now = useRef({ at: FITTED, fit, room, onStep, onAway, reduced });
  Object.assign(now.current, { fit, room, onStep, onAway, reduced });
  const own = () => (read.size === null || now.current.fit === null ? 1 : read.size.width / now.current.fit.width);

  const hand = useMemo(() => {
    /** The room's middle on the page, asked when it is laid out and as a hand lands. */
    let middle: Point = { x: 0, y: 0 };
    let from: { at: Stand; touches: Point[] } = { at: FITTED, touches: [] };
    let pinched = false;
    let mouse = false;
    let tapped = 0;
    const put = (next: Stand, gently = false) => {
      const { fit: size, room: of } = now.current;
      if (size === null || of === null) return;
      const at = (now.current.at = next.scale <= 1 ? FITTED : held(next, size, of));
      setLarger(at.scale > 1);
      for (const part of ["scale", "x", "y"] as const) {
        if (gently && !now.current.reduced) Animated.timing(moved[part], { toValue: at[part], duration: motion.quickMs, useNativeDriver: false }).start();
        else moved[part].setValue(at[part]);
      }
    };
    const to = (scale: number, point: Point, gently = false) => put(zoomed(now.current.at, Math.max(1, Math.min(mostScale(own()), scale)), point), gently);
    const move = (x: number, y: number) => {
      const { at, room: of } = now.current;
      if (at.scale <= 1 || of === null) return false;
      put({ ...at, x: at.x - (x * of.width) / 2, y: at.y - (y * of.height) / 2 }, true);
      return true;
    };
    const press = (point: Point) => (now.current.at.scale > 1 ? put(FITTED, true) : to(pressScale(own()), point, true));
    const points = (event: GestureResponderEvent): Point[] => {
      const { touches, pageX, pageY } = event.nativeEvent;
      const all = touches?.length > 0 ? [...touches] : [{ pageX, pageY }];
      return all.slice(0, 2).map((each) => ({ x: each.pageX, y: each.pageY }));
    };
    /** Counted from the room's middle, as a picture's stand is. */
    const inRoom = (point: Point): Point => ({ x: point.x - middle.x, y: point.y - middle.y });
    const place = () => box.current?.measureInWindow((x, y, width, height) => (middle = { x: x + width / 2, y: y + height / 2 }));
    const start = (event: GestureResponderEvent) => {
      from = { at: now.current.at, touches: points(event) };
    };
    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        pinched = false;
        place();
        start(event);
      },
      onPanResponderMove: (event, gesture) => {
        const touches = points(event);
        // A finger came or went: what follows is counted from here.
        if (touches.length !== from.touches.length) return start(event);
        const [a, b] = touches;
        const [c, d] = from.touches;
        if (b !== undefined && d !== undefined) {
          pinched = true;
          const apart = (p: Point, q: Point) => Math.max(1, Math.hypot(p.x - q.x, p.y - q.y));
          const was = inRoom({ x: (c!.x + d.x) / 2, y: (c!.y + d.y) / 2 });
          const is = inRoom({ x: (a!.x + b.x) / 2, y: (a!.y + b.y) / 2 });
          const scale = Math.max(1, Math.min(mostScale(own()), (from.at.scale * apart(a!, b)) / apart(c!, d)));
          const next = zoomed(from.at, scale, was);
          return put({ scale, x: next.x + is.x - was.x, y: next.y + is.y - was.y });
        }
        const [dx, dy] = [a!.x - c!.x, a!.y - c!.y];
        if (from.at.scale > 1) return put({ ...from.at, x: from.at.x + dx, y: from.at.y + dy });
        if (mouse || pinched) return;
        // Fitted, it follows the finger the way it set off.
        const across = Math.abs(gesture.dx) >= Math.abs(gesture.dy);
        moved.x.setValue(across ? dx : 0);
        moved.y.setValue(across ? 0 : Math.max(0, dy));
      },
      onPanResponderRelease: (event, { dx, dy }) => {
        if (pinched) return;
        if (Math.hypot(dx, dy) < STILL_PX) {
          const { fit: size, at } = now.current;
          const point = inRoom(from.touches[0]!);
          if (size === null) return;
          if (!on(point, at, size)) return now.current.onAway();
          if (mouse) return press(point);
          const again = event.nativeEvent.timestamp - tapped < DOUBLE_MS;
          tapped = again ? 0 : event.nativeEvent.timestamp;
          return again ? press(point) : put(at);
        }
        if (mouse || now.current.at.scale > 1) return;
        if (Math.abs(dx) >= Math.abs(dy) ? Math.abs(dx) > SWIPE_PX && now.current.onStep(dx < 0 ? 1 : -1) : dy > AWAY_PX) {
          if (Math.abs(dy) > Math.abs(dx)) now.current.onAway();
          return;
        }
        put(FITTED, true);
      },
      onPanResponderTerminate: () => put(now.current.at, true),
    });
    return {
      put,
      to,
      press,
      move,
      handlers: responder.panHandlers,
      place,
      by: (type: string) => void (mouse = type === "mouse"),
      middle: () => middle,
    };
    // Everything it reads that changes is in `now`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A window that changes size, or a phone that is turned, fits it again.
  const [width, height] = [fit?.width, fit?.height];
  useEffect(() => hand.put(FITTED), [hand, width, height]);
  useEffect(() => {
    keys.current = { by: (factor) => hand.to(now.current.at.scale * factor, { x: 0, y: 0 }, true), fit: () => hand.put(FITTED, true), move: hand.move, press: () => hand.press({ x: 0, y: 0 }) };
    return () => {
      keys.current = null;
    };
  }, [keys, hand]);
  const tell = useRef(onLarger);
  tell.current = onLarger;
  useEffect(() => tell.current(larger), [larger]);
  useEffect(() => {
    const node = Platform.OS === "web" ? (box.current as unknown as HTMLElement | null) : null;
    if (node === null) return;
    // Two fingers on a trackpad: apart they zoom (a wheel with Control held), together they move a larger one.
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const { x, y } = hand.middle();
      const { at } = now.current;
      if (event.ctrlKey || event.metaKey) hand.to(at.scale * Math.exp(-event.deltaY * 0.01), { x: event.clientX - x, y: event.clientY - y });
      else if (at.scale > 1) hand.put({ ...at, x: at.x - event.deltaX, y: at.y - event.deltaY });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [hand]);

  return (
    <View
      ref={box}
      style={styles.room}
      onLayout={(event) => {
        setRoom({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height });
        hand.place();
      }}
      onPointerDown={(event) => hand.by(event.nativeEvent.pointerType)}
      {...hand.handlers}
      testID="agent-mail-picture-room"
    >
      {fit === null ? null : (
        <Animated.View style={[fit, CURSOR[larger ? "larger" : "fitted"], { transform: [{ translateX: moved.x }, { translateY: moved.y }, { scale: moved.scale }] }]} testID="agent-mail-picture-full">
          <Image source={{ uri: read.url }} accessibilityLabel={name} accessibilityIgnoresInvertColors resizeMode="contain" style={styles.fill} />
          <View style={styles.edge} />
        </Animated.View>
      )}
    </View>
  );
}

const CURSOR = StyleSheet.create({ fitted: { cursor: "zoom-in" } as never, larger: { cursor: "grab" } as never });
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The browser leaves every touch here to the picture.
    room: { flex: 1, minHeight: 0, alignItems: "center", justifyContent: "center", overflow: "hidden", touchAction: "none", userSelect: "none" } as never,
    // A pale picture on paper still shows where it ends.
    edge: { position: "absolute", inset: 0, borderWidth: 1, borderColor: colors.line },
    fill: { width: "100%", height: "100%" },
  });
