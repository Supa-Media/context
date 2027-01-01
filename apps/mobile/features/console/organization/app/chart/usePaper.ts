import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Gesture } from "react-native-gesture-handler";
import { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSharedReducedMotion } from "../../../../design/components/Reveal";
import { motion } from "../../../../design/tokens";
import { chainOf } from "../model";
import { homeOf, useOrg } from "../orgUi";
import type { Plan } from "./plan";
import { fitView, keepInSight, openView, showRect, SMALLEST_FIT, wholeView, zoomView, type Size, type View } from "./view";

/** `View`, as a type a shared value can glide between. */
type At = { x: number; y: number; k: number };
/** How far a finger goes before it drags the paper, so a press on a card is still a press. */
const SLACK = 6;

/**
 * The app's half of `usePaper.web.ts`, by the same rules: the paper lies where it begins until somebody moves it, then
 * where they put it, and it moves by itself only for a position asked for elsewhere that is out of sight. The fingers
 * are read and the paper moved on the gesture thread.
 */
export function usePaper(plan: Plan | null, box: Size | null, foot: number | undefined) {
  const ui = useOrg();
  const reduced = useSharedReducedMotion();
  const paper = useSharedValue<At>({ x: 0, y: 0, k: 1 });
  const from = useSharedValue<At>({ x: 0, y: 0, k: 1 });
  const pinching = useSharedValue(false);
  const about = useSharedValue({ x: 0, y: 0 });
  const room = useMemo((): Size | null => (box === null ? null : { ...box, ...(foot === undefined ? {} : { foot }) }), [box, foot]);
  /** Moved or zoomed by hand since it was last where it begins. */
  const moved = useRef(false);
  const wanted = useRef<string | null>(null);
  const last = useRef<{ plan: Plan; team: string | null; room: Size; folded: ReadonlySet<string>; rest: ReadonlySet<string> } | null>(null);
  const now = useRef({ ui, plan, room });
  now.current = { ui, plan, room };

  const place = useCallback(
    ({ x, y, k }: View, glide: boolean) => {
      const to: At = { x, y, k };
      paper.value = glide && !reduced ? withTiming(to, { duration: motion.crossMs, easing: Easing.bezier(...motion.easeBezier) }) : to;
    },
    [paper, reduced],
  );
  const begin = (of: Plan, size: Size) => (ui.compact ? openView(of, of.nodes.find((node) => node.key === `seat:${ui.team?.id}`), size) : fitView(of, size));

  /** Brings `wanted` into sight; where it is folded in with the others, that opens and this runs again. */
  const show = useCallback(() => {
    const { ui, plan, room } = now.current;
    const id = wanted.current;
    if (id === null || plan === null || room === null) return;
    const node = plan.nodes.find((each) => each.key === `seat:${id}`);
    if (node === undefined) {
      const above = new Set([id, ...chainOf(ui.model, id).map((seat) => seat.id)]);
      const line = plan.nodes.find(({ card }) => card.kind === "rest" && !card.open && card.seats.some((seat) => above.has(seat.id)));
      if (line?.card.kind === "rest") ui.toggleRest(line.card.id);
      else wanted.current = null;
      return;
    }
    wanted.current = null;
    const at = paper.value;
    const to = showRect(at, node, room);
    if (to !== at) place(to, true);
  }, [paper, place]);

  useLayoutEffect(() => {
    if (plan === null || room === null) return;
    const [was, team] = [last.current, ui.team?.id ?? null];
    last.current = { plan, team, room, folded: ui.folded, rest: ui.rest };
    if (was === null || was.team !== team) {
      moved.current = false;
      place(begin(plan, room), false);
      // Opened by its address: it is in sight once its page is put away.
      if (was === null && ui.open !== null) wanted.current = homeOf(ui, ui.open);
      return show();
    }
    if (was.plan === plan && was.room === room) return;
    // Folding or unfolding from a card: that card stays under the thumb, at the same size.
    const key = flipped(was.folded, ui.folded, "seat") ?? flipped(was.rest, ui.rest, "rest");
    const [then, there] = [was.plan, plan].map((each) => each.nodes.find((node) => node.key === key));
    const { x, y, k } = paper.value;
    if (then !== undefined && there !== undefined) place(keepInSight({ k, x: x + (then.x - there.x) * k, y: y + (then.y - there.y) * k }, plan, room), true);
    else if (moved.current || ui.open !== null) place(keepInSight(paper.value, plan, room), false);
    else place(begin(plan, room), false);
    show();
    // Only a new plan or another size moves the paper; the rest is read as it is then.
  }, [plan, room]);

  const seen = useRef(ui.sight);
  useEffect(() => {
    if (ui.sight === seen.current) return;
    seen.current = ui.sight;
    wanted.current = ui.sight?.id ?? null;
    show();
  }, [ui.sight, show]);

  const byHand = useCallback(() => {
    moved.current = true;
    wanted.current = null;
  }, []);
  const [w, h] = [plan?.w ?? 0, plan?.h ?? 0];
  const gesture = useMemo(() => {
    const size = room ?? { width: 0, height: 0 };
    const ready = room !== null && w > 0;
    const drag = Gesture.Pan()
      .enabled(ready)
      .minDistance(SLACK)
      .maxPointers(1)
      .onStart(() => {
        runOnJS(byHand)();
      })
      // Step by step, so a pinch in the middle of a drag leaves nothing for the drag to jump back to.
      .onChange((event) => {
        if (pinching.value) return;
        const { x, y, k } = paper.value;
        paper.value = { ...keepInSight({ k, x: x + event.changeX, y: y + event.changeY }, { w, h }, size) };
      });
    const pinch = Gesture.Pinch()
      .enabled(ready)
      .onStart((event) => {
        pinching.value = true;
        from.value = paper.value;
        about.value = { x: event.focalX, y: event.focalY };
        runOnJS(byHand)();
      })
      .onUpdate((event) => {
        // The last finger to lift would drag the middle to itself.
        if (event.numberOfPointers < 2) return;
        const { x, y } = about.value;
        const to = zoomView(from.value, event.scale, x, y);
        paper.value = { ...keepInSight({ k: to.k, x: to.x + event.focalX - x, y: to.y + event.focalY - y }, { w, h }, size) };
      })
      .onFinalize(() => {
        pinching.value = false;
      });
    return Gesture.Simultaneous(pinch, drag);
  }, [room, w, h, paper, from, about, pinching, byHand]);

  const zoom = (by: number) => {
    if (plan === null || room === null) return;
    byHand();
    place(keepInSight(zoomView(paper.value, by, room.width / 2, (room.height - (room.foot ?? 0)) / 2), plan, room), true);
  };
  const fit = () => {
    if (plan === null || room === null) return;
    moved.current = false;
    place(ui.compact ? wholeView(plan, room) : fitView(plan, room, SMALLEST_FIT), true);
  };
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: paper.value.x }, { translateY: paper.value.y }, { scale: paper.value.k }] }));
  return { gesture, moved: style, zoom, fit };
}

/** The card whose team or line was just folded or unfolded. */
function flipped(was: ReadonlySet<string>, now: ReadonlySet<string>, kind: "seat" | "rest"): string | undefined {
  if (was === now) return undefined;
  const id = [...now].find((each) => !was.has(each)) ?? [...was].find((each) => !now.has(each));
  return id === undefined ? undefined : `${kind}:${id}`;
}
