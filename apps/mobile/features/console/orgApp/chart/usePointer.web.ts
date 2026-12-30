import { useEffect, useRef, useState, type RefObject } from "react";
import type { Hauled } from "./ChartCards";
import type { Held } from "./drops";
import { zoomView, type View } from "./view";

/** How far a press may wander and still be a press. */
const SLACK = 6;
/** Held over a folded line this long, it opens, so an area can go to anybody. */
const OPENS_MS = 450;
const BESIDE = [12, 8] as const;
/** Pixels in one line of a wheel that counts in lines. */
const WHEEL_LINE = 16;
/** The most one turn of a mouse's wheel zooms by; a trackpad sends many smaller ones. */
const WHEEL_MOST = 45;

export interface PointerInput {
  readonly paper: RefObject<HTMLDivElement | null>;
  readonly view: () => View;
  /** Moves the paper by hand, at once. */
  readonly move: (to: View) => void;
  readonly canLift: (held: Held) => boolean;
  readonly canDrop: (held: Held, onto: string) => boolean;
  readonly drop: (held: Held, onto: string) => void;
  readonly openRest: (manager: string) => void;
  /** What lies behind a strip of tape once it is off its card. */
  readonly ground: string;
}

/**
 * The mouse on the chart: drag the paper to move it, a card or a pill to pick it up, the wheel to scroll, a pinch or
 * the wheel with Control to zoom. A finger only ever moves and pinches the paper, so scrolling never carries a card off.
 * Answers what is being carried and what it is over.
 */
export function usePointer(input: PointerInput): Hauled | null {
  const now = useRef(input);
  now.current = input;
  const [hauled, setHauled] = useState<Hauled | null>(null);

  useEffect(() => {
    const paper = input.paper.current;
    if (paper === null) return;
    const fingers = new Map<number, { x: number; y: number }>();
    let end: (() => void) | null = null;

    const pan = (from: { x: number; y: number }): ((e: PointerEvent) => void) => {
      const start = now.current.view();
      paper.style.cursor = "grabbing";
      return (e) => now.current.move({ ...start, x: start.x + e.clientX - from.x, y: start.y + e.clientY - from.y });
    };

    const down = (e: PointerEvent) => {
      const target = e.target as Element;
      // A finger that comes down on one of the cards' own small buttons may still be about to drag the paper.
      if (e.button !== 0 || target.closest(e.pointerType === "touch" ? '[data-still="tools"]' : "[data-still]") !== null) return;
      if (e.pointerType === "touch") {
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.size > 1) {
          end?.();
          return pinch();
        }
      }
      if (end !== null) return;
      const from = { x: e.clientX, y: e.clientY };
      const lifted = e.pointerType === "touch" ? null : heldAt(target);
      const held = lifted !== null && now.current.canLift(lifted.held) ? lifted : null;
      let go: ((e: PointerEvent) => void) | null = null;
      let haul: ReturnType<typeof lift> | null = null;
      const move = (to: PointerEvent) => {
        if (go === null) {
          if (Math.hypot(to.clientX - from.x, to.clientY - from.y) < SLACK) return;
          if (held !== null) haul = lift(held.held, held.element, from);
          go = haul?.move ?? pan(from);
        }
        go(to);
      };
      const stop = (up?: Event) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
        window.removeEventListener("keydown", key, true);
        paper.style.cursor = "";
        end = null;
        const released = up?.type === "pointerup";
        if (go !== null && released) swallowClick();
        haul?.done(released);
      };
      const key = (pressed: KeyboardEvent) => {
        if (pressed.key !== "Escape" || haul === null) return;
        pressed.stopImmediatePropagation();
        pressed.preventDefault();
        // The button is still down: its release must not press what it is over.
        window.addEventListener("pointerup", swallowClick, { once: true });
        stop();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
      window.addEventListener("keydown", key, true);
      end = () => stop();
    };

    const lift = (held: Held, element: HTMLElement, from: { x: number; y: number }) => {
      const { k } = now.current.view();
      const box = element.getBoundingClientRect();
      const ghost = ghostOf(element, k);
      if (held.kind !== "seat") ghost.style.background = now.current.ground;
      // A card moves as if by hand; a strip hangs beside the pointer, so what it would land on is in view.
      const [left, top] = held.kind === "seat" ? [box.left - from.x, box.top - from.y] : BESIDE;
      let over: string | null = null;
      let line: string | null = null;
      let wait: ReturnType<typeof setTimeout> | undefined;
      setHauled({ ...held, over });
      return {
        move: (e: PointerEvent) => {
          ghost.style.transform = `translate(${left + e.clientX}px, ${top + e.clientY}px) scale(${k}) rotate(1.2deg)`;
          const under = document.elementFromPoint(e.clientX, e.clientY);
          const rest = under?.closest<HTMLElement>('[data-rest][aria-expanded="false"]')?.dataset.rest ?? null;
          if (rest !== line) {
            clearTimeout(wait);
            line = rest;
            if (rest !== null) wait = setTimeout(() => now.current.openRest(rest), OPENS_MS);
          }
          const id = held.kind === "metric" ? under?.closest<HTMLElement>("[data-area]")?.dataset.area : under?.closest<HTMLElement>("[data-seat]")?.dataset.seat;
          const next = id !== undefined && now.current.canDrop(held, id) ? id : null;
          if (next === over) return;
          over = next;
          setHauled({ ...held, over });
        },
        done: (released: boolean) => {
          clearTimeout(wait);
          ghost.remove();
          setHauled(null);
          if (released && over !== null) now.current.drop(held, over);
        },
      };
    };

    const pinch = () => {
      const [a, b] = [...fingers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const box = paper.getBoundingClientRect();
      const start = now.current.view();
      const far = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const move = (e: PointerEvent) => {
        if (!fingers.has(e.pointerId)) return;
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [c, d] = [...fingers.values()];
        if (c === undefined || d === undefined) return;
        const to = zoomView(start, Math.hypot(c.x - d.x, c.y - d.y) / far, mid.x - box.left, mid.y - box.top);
        now.current.move({ ...to, x: to.x + (c.x + d.x) / 2 - mid.x, y: to.y + (c.y + d.y) / 2 - mid.y });
      };
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
        swallowClick();
        end = null;
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
      end = stop;
    };
    const lost = (e: PointerEvent) => fingers.delete(e.pointerId);

    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest("[data-still='tools']") !== null) return;
      e.preventDefault();
      const view = now.current.view();
      const by = e.deltaMode === 1 ? WHEEL_LINE : 1;
      if (e.ctrlKey || e.metaKey) {
        const box = paper.getBoundingClientRect();
        now.current.move(zoomView(view, Math.exp(-Math.max(-WHEEL_MOST, Math.min(WHEEL_MOST, e.deltaY * by)) / 240), e.clientX - box.left, e.clientY - box.top));
      } else now.current.move({ ...view, x: view.x - e.deltaX * by, y: view.y - e.deltaY * by });
    };
    // A face is a picture, and the browser would carry the picture off instead.
    const noDrag = (e: Event) => e.preventDefault();

    paper.addEventListener("pointerdown", down);
    paper.addEventListener("wheel", wheel, { passive: false });
    paper.addEventListener("dragstart", noDrag);
    window.addEventListener("pointerup", lost);
    window.addEventListener("pointercancel", lost);
    return () => {
      end?.();
      paper.removeEventListener("pointerdown", down);
      paper.removeEventListener("wheel", wheel);
      paper.removeEventListener("dragstart", noDrag);
      window.removeEventListener("pointerup", lost);
      window.removeEventListener("pointercancel", lost);
    };
  }, [input.paper]);

  return hauled;
}

function heldAt(target: Element): { held: Held; element: HTMLElement } | null {
  const element = target.closest<HTMLElement>("[data-metric], [data-area], [data-seat]");
  if (element === null) return null;
  const { metric, area, seat } = element.dataset;
  const held: Held = metric !== undefined ? { kind: "metric", id: metric } : area !== undefined ? { kind: "area", id: area } : { kind: "seat", id: seat! };
  return { held, element };
}

/** A copy of what was picked up, under the pointer and over everything, that nothing can find or press. */
function ghostOf(element: HTMLElement, k: number): HTMLElement {
  const ghost = element.cloneNode(true) as HTMLElement;
  for (const each of [ghost, ...ghost.querySelectorAll<HTMLElement>("*")]) for (const name of ["data-seat", "data-area", "data-metric", "data-node", "data-testid", "tabindex"]) each.removeAttribute(name);
  const box = element.getBoundingClientRect();
  Object.assign(ghost.style, { position: "fixed", left: "0", top: "0", width: `${box.width / k}px`, height: `${box.height / k}px`, transformOrigin: "0 0", transform: `translate(${box.left}px, ${box.top}px) scale(${k})`, pointerEvents: "none", zIndex: "9999" });
  ghost.setAttribute("aria-hidden", "true");
  document.body.append(ghost);
  return ghost;
}

/** The click that follows a drag is part of the drag. */
function swallowClick() {
  const stop = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", stop, true), 60);
}
