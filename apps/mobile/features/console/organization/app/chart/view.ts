/**
 * Where the paper is under the window: how far it is moved and how large it is drawn. Pure. The functions marked
 * `worklet` also run on the phone's gesture thread.
 */
import { EDGE, LARGEST, LEAST, TOOLS } from "./sizes";

export interface View {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
  /** What stands over the paper at its foot: the key and the zoom buttons, and on a phone the bar of tabs under them. */
  readonly foot?: number;
}
interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export const SMALLEST_FIT = 0.4;
const RANGE = { least: 0.2, most: 1.8 };
/** How large a phone draws a chart too wide for it: a card's words can be read, and the next one shows there is more. */
const PHONE = 0.76;
/** This much of the chart always stays in the window. */
const KEPT = 80;

function footOf(box: Size): number {
  "worklet";
  return box.foot ?? TOOLS;
}

/** All of it, or as much as fits with words no smaller than `least` allows. */
export function fitView(plan: { readonly w: number; readonly h: number }, box: Size, least = LEAST): View {
  const k = Math.max(least, Math.min(LARGEST, (box.width - EDGE) / plan.w, (box.height - EDGE - footOf(box)) / plan.h));
  return { k, x: Math.max(EDGE / 2, (box.width - plan.w * k) / 2), y: Math.max(EDGE / 2, Math.min(TOOLS, (box.height - footOf(box) - plan.h * k) / 2)) };
}

/** All of it in the middle of a phone, however small that is. */
export function wholeView(plan: { readonly w: number; readonly h: number }, box: Size): View {
  const [across, down] = [box.width - EDGE, box.height - EDGE - footOf(box)];
  const k = Math.max(RANGE.least, Math.min(LARGEST, across / plan.w, down / plan.h));
  return { k, x: (box.width - plan.w * k) / 2, y: Math.max(EDGE / 2, (box.height - footOf(box) - plan.h * k) / 2) };
}

/** Where a phone's chart begins: all of it where that can be read, and otherwise the top position in the middle, its team under it. */
export function openView(plan: { readonly w: number; readonly h: number }, top: Rect | undefined, box: Size): View {
  const whole = wholeView(plan, box);
  if (whole.k >= PHONE) return { ...whole, y: Math.min(TOOLS, whole.y) };
  const middle = top === undefined ? plan.w / 2 : top.x + top.w / 2;
  return { k: PHONE, x: box.width / 2 - middle * PHONE, y: EDGE - (top?.y ?? 0) * PHONE };
}

/** Whether all of it shows at this size. */
export const fits = (plan: { readonly w: number; readonly h: number }, k: number, box: Size) => plan.w * k <= box.width - EDGE && plan.h * k <= box.height - EDGE / 2 - footOf(box);

/** Larger or smaller round the point under the pointer. */
export function zoomView(view: View, factor: number, px: number, py: number): View {
  "worklet";
  const k = Math.max(RANGE.least, Math.min(RANGE.most, view.k * factor));
  return { k, x: px - ((px - view.x) * k) / view.k, y: py - ((py - view.y) * k) / view.k };
}

/** Never so far that the chart is lost past an edge. */
export function keepInSight(view: View, plan: { readonly w: number; readonly h: number }, box: Size): View {
  "worklet";
  return {
    k: view.k,
    x: Math.min(box.width - KEPT, Math.max(KEPT - plan.w * view.k, view.x)),
    y: Math.min(box.height - footOf(box) - KEPT + TOOLS, Math.max(KEPT - plan.h * view.k, view.y)),
  };
}

/** Moved as little as fills the window: all of the chart where it fits, and no empty edge where it doesn't. */
export function fillRoom(view: View, plan: { readonly w: number; readonly h: number }, box: Size): View {
  const along = (at: number, drawn: number, from: number, to: number) => Math.min(Math.max(from, to - drawn), Math.max(Math.min(from, to - drawn), at));
  return { k: view.k, x: along(view.x, plan.w * view.k, EDGE / 2, box.width - EDGE / 2), y: along(view.y, plan.h * view.k, EDGE / 2, box.height - footOf(box)) };
}

/** Brings a card into the window. Answers the same view when it is already there, so nothing moves without a reason. */
export function showRect(view: View, rect: Rect, box: Size): View {
  const [left, top] = [view.x + rect.x * view.k, view.y + rect.y * view.k];
  const [right, bottom] = [left + rect.w * view.k, top + rect.h * view.k];
  const [across, down] = [box.width - EDGE, box.height - footOf(box)];
  const inside = left >= 0 && top >= 0 && right <= box.width && bottom <= box.height;
  if (inside) return view;
  const dx = left < EDGE ? EDGE - left : right > across ? Math.max(EDGE - left, across - right) : 0;
  const dy = top < EDGE ? EDGE - top : bottom > down ? Math.max(EDGE - top, down - bottom) : 0;
  return { k: view.k, x: view.x + dx, y: view.y + dy };
}
