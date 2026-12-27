import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useSharedReducedMotion } from "../../../design/components/Reveal";
import { focusFromKeyboard } from "../../../design/focusModality";
import { motion } from "../../../design/tokens";
import { areaIn, metricIn } from "../model";
import { useOrg, type OrgOpen, type OrgUi } from "../orgUi";
import type { Placed, Plan } from "./plan";
import { fillRoom, fits, fitView, keepInSight, openView, showRect, SMALLEST_FIT, wholeView, zoomView, type Size, type View } from "./view";

/** The side panel is in by then, and a second press of a double press has landed. */
const SETTLES_MS = 240;
/** What follows a press on the chart within this long is its doing. */
const PRESS_MS = 600;

/** Moved no more for this long, the paper is at rest. */
const RESTS_MS = 300;

const homeOf = (ui: OrgUi, open: OrgOpen): string | null => (open.kind === "seat" ? open.id : open.kind === "area" ? (areaIn(ui.model, open.id)?.seat ?? null) : (metricIn(ui.model, open.id)?.area.seat ?? null));
const sameShape = (a: Plan, b: Plan) => a.w === b.w && a.h === b.h && a.nodes.length === b.nodes.length && a.nodes.every((node, i) => { const was = b.nodes[i]!; return node.key === was.key && node.x === was.x && node.y === was.y && node.h === was.h; });

/**
 * Where the paper lies. It fits the window until somebody moves it, then stays where they put it. It moves by itself for
 * one reason only: a position asked for from somewhere else, the list or a search, is out of sight. A press on the chart
 * itself never moves it: the card pressed is under the pointer already (2026-12-25: "the animations shifts the positions
 * of the entire chart when clicking on roles"). Nothing here draws again to move it. `room` is what the
 * chart has with no panel open: it is fitted to that, so a panel only ever covers some of it.
 */
export function usePaper(plan: Plan | null, room: Size | null, held: RefObject<boolean>): { paper: RefObject<HTMLDivElement | null>; world: RefObject<HTMLDivElement | null>; view: () => View; move: (to: View) => void; zoom: (by: number) => void; fit: () => void; settle: () => void; press: (target: EventTarget | null) => void; onFocus: (e: { target: EventTarget }) => void } {
  const ui = useOrg();
  const reduced = useSharedReducedMotion();
  const paper = useRef<HTMLDivElement | null>(null);
  const world = useRef<HTMLDivElement | null>(null);
  const at = useRef<View>({ x: 0, y: 0, k: 1 });
  /** Moved or zoomed by hand since it was last fitted. */
  const moved = useRef(false);
  const last = useRef<{ plan: Plan; team: string | null; width: number; height: number; doing: readonly unknown[] } | null>(null);
  const wanted = useRef<string | null>(null);
  /** The others were just opened to show one of them, which may take more room than there was. */
  const opened = useRef(false);
  /** The card last pressed with the pointer; `press(null)` when that press became a drag. */
  const pressed = useRef<{ key: string; at: number } | null>(null);
  const justPressed = () => (pressed.current !== null && Date.now() - pressed.current.at < PRESS_MS ? pressed.current.key : null);
  const press = useCallback((target: EventTarget | null) => {
    const key = (target as Element | null)?.closest<HTMLElement>("[data-node]")?.dataset.node;
    pressed.current = key === undefined ? null : { key, at: Date.now() };
  }, []);
  const now = useRef({ ui, plan, reduced });
  now.current = { ui, plan, reduced };

  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(resting.current), []);
  const foot = useRef(room?.foot);
  foot.current = room?.foot;
  const box = (): Size => ({ width: paper.current?.clientWidth ?? 0, height: paper.current?.clientHeight ?? 0, foot: foot.current });
  const place = useCallback((to: View, glide: boolean) => {
    if (world.current === null) return;
    at.current = to;
    world.current.style.transition = glide && !now.current.reduced ? `transform ${motion.crossMs}ms ${motion.ease}` : "none";
    world.current.style.willChange = "transform";
    clearTimeout(resting.current);
    // On a layer of its own only while it moves: kept there, its words would be drawn at the size they had when it began.
    resting.current = setTimeout(() => world.current?.style.removeProperty("will-change"), RESTS_MS);
    world.current.style.transform = `translate(${to.x}px, ${to.y}px) scale(${to.k})`;
  }, []);

  /** Where the paper lies until somebody moves it. */
  const begin = (plan: Plan, size: Size) => (now.current.ui.compact ? openView(plan, plan.nodes.find((node) => node.key === `seat:${now.current.ui.team?.id}`), size) : fitView(plan, size));

  /** Brings `wanted` into sight; where it is folded in with the others, that opens and this runs again. */
  const show = useCallback(() => {
    const { ui, plan } = now.current;
    const id = wanted.current;
    if (id === null || plan === null) return;
    const node = plan.nodes.find((each) => each.key === `seat:${id}`);
    if (node === undefined) {
      const line = plan.nodes.find(({ card }) => card.kind === "rest" && !card.open && card.seats.some((seat) => seat.id === id || within(ui, id, seat.id)));
      if (line?.card.kind === "rest") {
        opened.current = true;
        ui.toggleRest(line.card.id);
      } else wanted.current = null;
      return;
    }
    wanted.current = null;
    const to = showRect(at.current, node, box());
    if (to !== at.current) place(to, true);
  }, [place]);

  useLayoutEffect(() => {
    if (plan === null) return;
    const [was, size, team] = [last.current, box(), ui.team?.id ?? null];
    const doing = [ui.folded, ui.rest, ui.show, ui.pills, ui.edits, room];
    last.current = { plan, team, width: size.width, height: size.height, doing };
    if (was === null || was.team !== team) {
      moved.current = false;
      place(begin(plan, room ?? size), false);
      if (!reduced) rise(world.current);
      if (was === null && ui.open !== null) wanted.current = homeOf(ui, ui.open);
      return show();
    }
    if (sameShape(was.plan, plan) && was.height === size.height) return;
    // Nobody here did anything: a font, a name or a number came, or a note changed. The chart is right at once, and still.
    if (doing.every((each, i) => each === was.doing[i])) {
      place(moved.current || ui.open !== null || held.current ? keepInSight(at.current, plan, size) : begin(plan, room ?? size), false);
      return show();
    }
    const [from, to] = [was.plan, plan].map((each) => each.nodes.find((node) => node.key === justPressed()));
    // Folding or unfolding from a card: that card stays under the pointer, at the same size, as far as the rest of the
    // chart still fills the window. Where nobody has moved the paper and it no longer fits at that size, it is fitted again.
    if (from !== undefined && to !== undefined && !held.current && (moved.current || fits(plan, at.current.k, room ?? size))) {
      const { x, y, k } = at.current;
      place(fillRoom({ k, x: x + (from.x - to.x) * k, y: y + (from.y - to.y) * k }, plan, size), true);
    }
    // With the panel open, or something in hand, the chart stays under the eye.
    else if (!moved.current && (ui.open === null || opened.current) && !held.current) place(begin(plan, room ?? size), true);
    else place(keepInSight(at.current, plan, size), true);
    opened.current = false;
    if (!reduced) slide(world.current, was.plan.nodes, plan.nodes);
    show();
    // Only a new plan moves the paper; the rest is read as it is then.
  }, [plan]);

  const seen = useRef(ui.sight);
  useEffect(() => {
    if (ui.sight === seen.current) return;
    seen.current = ui.sight;
    if (justPressed() !== null) return;
    wanted.current = ui.sight?.id ?? null;
    const later = setTimeout(show, SETTLES_MS);
    return () => clearTimeout(later);
  }, [ui.sight, show]);
  // A name is written on its card, so the card can't be behind the panel.
  useEffect(() => {
    if (ui.naming === null) return;
    wanted.current = ui.naming;
    const later = setTimeout(show, SETTLES_MS);
    return () => clearTimeout(later);
  }, [ui.naming, show]);

  const view = useCallback(() => at.current, []);
  const move = useCallback(
    (to: View) => {
      const { plan } = now.current;
      if (plan === null) return;
      moved.current = true;
      wanted.current = null;
      place(keepInSight(to, plan, box()), false);
    },
    [place],
  );
  const zoom = (by: number) => {
    if (plan === null) return;
    moved.current = true;
    const size = box();
    place(keepInSight(zoomView(at.current, by, size.width / 2, (size.height - (ui.compact ? (size.foot ?? 0) : 0)) / 2), plan, size), true);
  };
  const fit = () => {
    if (plan === null) return;
    moved.current = false;
    place(ui.compact ? wholeView(plan, box()) : fitView(plan, box(), SMALLEST_FIT), true);
  };
  /** Whatever was carried has been put down: the paper goes back to fitting, if it was. */
  const settle = useCallback(() => {
    const { ui, plan } = now.current;
    if (plan !== null && !moved.current && ui.open === null) place(begin(plan, box()), true);
  }, [place]);
  /** The browser scrolls a focused card into view by moving what is inside the paper; the paper moves instead. */
  const onFocus = ({ target }: { target: EventTarget }) => {
    paper.current?.scrollTo?.(0, 0);
    const key = (target as Element).closest<HTMLElement>("[data-node]")?.dataset.node;
    const node = plan?.nodes.find((each) => each.key === key);
    if (node === undefined || !focusFromKeyboard()) return;
    const to = showRect(at.current, node, box());
    if (to !== at.current) place(to, true);
  };
  return { paper, world, view, move, zoom, fit, settle, press, onFocus };
}

function within(ui: OrgUi, id: string, manager: string): boolean {
  const seen = new Set<string>();
  for (let at: string | null = id; at !== null && !seen.has(at); at = ui.model.seats.find((seat) => seat.id === at)?.parent ?? null) {
    if (at === manager) return true;
    seen.add(at);
  }
  return false;
}

const timing = { duration: motion.crossMs, easing: motion.ease };
const cards = (world: HTMLElement) => [...world.querySelectorAll<HTMLElement>("[data-node]")];

/** A new team arrives: its cards appear where they belong. */
function rise(world: HTMLElement | null) {
  for (const card of world === null ? [] : cards(world)) card.animate?.([{ opacity: 0 }, {}], timing);
}

/** The same team in another arrangement: each card goes from where it was to where it is now, and the lines are drawn again. */
function slide(world: HTMLElement | null, was: readonly Placed[], now: readonly Placed[]) {
  if (world === null) return;
  const [before, after] = [new Map(was.map((node) => [node.key, node])), new Map(now.map((node) => [node.key, node]))];
  for (const card of cards(world)) {
    const [from, to] = [before.get(card.dataset.node!), after.get(card.dataset.node!)];
    if (from === undefined || to === undefined) card.animate?.([{ opacity: 0 }, {}], timing);
    else if (from.x !== to.x || from.y !== to.y) card.animate?.([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, {}], timing);
  }
  world.querySelector("[data-lines]")?.animate?.([{ opacity: 0 }, {}], timing);
}
