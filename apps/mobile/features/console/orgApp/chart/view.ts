/** Where the paper is under the window: how far it is moved and how large it is drawn. Pure. */
import { EDGE, LARGEST, LEAST, TOOLS } from "./sizes";

export interface View {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export const SMALLEST_FIT = 0.4;
const RANGE = { least: 0.2, most: 1.8 };
/** This much of the chart always stays in the window. */
const KEPT = 80;

/** All of it, or as much as fits with words no smaller than `least` allows. */
export function fitView(plan: { readonly w: number; readonly h: number }, box: Size, least = LEAST): View {
  const k = Math.max(least, Math.min(LARGEST, (box.width - EDGE) / plan.w, (box.height - EDGE - TOOLS) / plan.h));
  return { k, x: Math.max(EDGE / 2, (box.width - plan.w * k) / 2), y: Math.max(EDGE / 2, Math.min(TOOLS, (box.height - TOOLS - plan.h * k) / 2)) };
}

/** Whether all of it shows at this size. */
export const fits = (plan: { readonly w: number; readonly h: number }, k: number, box: Size) => plan.w * k <= box.width - EDGE && plan.h * k <= box.height - EDGE / 2 - TOOLS;

/** Larger or smaller round the point under the pointer. */
export function zoomView(view: View, factor: number, px: number, py: number): View {
  const k = Math.max(RANGE.least, Math.min(RANGE.most, view.k * factor));
  return { k, x: px - ((px - view.x) * k) / view.k, y: py - ((py - view.y) * k) / view.k };
}

/** Never so far that the chart is lost past an edge. */
export function keepInSight(view: View, plan: { readonly w: number; readonly h: number }, box: Size): View {
  return {
    k: view.k,
    x: Math.min(box.width - KEPT, Math.max(KEPT - plan.w * view.k, view.x)),
    y: Math.min(box.height - KEPT, Math.max(KEPT - plan.h * view.k, view.y)),
  };
}

/** Moved as little as fills the window: all of the chart where it fits, and no empty edge where it doesn't. */
export function fillRoom(view: View, plan: { readonly w: number; readonly h: number }, box: Size): View {
  const along = (at: number, drawn: number, from: number, to: number) => Math.min(Math.max(from, to - drawn), Math.max(Math.min(from, to - drawn), at));
  return { k: view.k, x: along(view.x, plan.w * view.k, EDGE / 2, box.width - EDGE / 2), y: along(view.y, plan.h * view.k, EDGE / 2, box.height - TOOLS) };
}

/** Brings a card into the window. Answers the same view when it is already there, so nothing moves without a reason. */
export function showRect(view: View, rect: Rect, box: Size): View {
  const [left, top] = [view.x + rect.x * view.k, view.y + rect.y * view.k];
  const [right, bottom] = [left + rect.w * view.k, top + rect.h * view.k];
  const [across, down] = [box.width - EDGE, box.height - TOOLS];
  const inside = left >= 0 && top >= 0 && right <= box.width && bottom <= box.height;
  if (inside) return view;
  const dx = left < EDGE ? EDGE - left : right > across ? Math.max(EDGE - left, across - right) : 0;
  const dy = top < EDGE ? EDGE - top : bottom > down ? Math.max(EDGE - top, down - bottom) : 0;
  return { k: view.k, x: view.x + dx, y: view.y + dy };
}
