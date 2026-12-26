/** Where a picture stands in its viewer: how much larger than fitted it is drawn, and how far its middle is off the room's. */

export interface Size {
  width: number;
  height: number;
}
export interface Stand {
  scale: number;
  x: number;
  y: number;
}
export interface Point {
  x: number;
  y: number;
}
export const FITTED: Stand = { scale: 1, x: 0, y: 0 };

/** The picture at its own size, or as much smaller as `room` asks for. */
export function fitted(picture: Size, room: Size): Size {
  const by = Math.min(1, room.width / picture.width, room.height / picture.height);
  return { width: picture.width * by, height: picture.height * by };
}

/** A press takes a picture to its own size, or to twice as large where it is drawn at about that already. */
const TWICE = 2;
/** A phone's fitted screenshot is a tenth of itself: a press stops short of losing the reader in it. */
const PRESS_MOST = 4;
/** Fingers and the wheel go at least this far. */
const MOST = 4;
export const pressScale = (own: number) => (own < 1.2 ? TWICE : Math.min(own, PRESS_MOST));
export const mostScale = (own: number) => Math.max(MOST, own);

/** Held so an edge of the picture never comes in from the room's, and a side that fits stays in the middle. */
export function held(at: Stand, fit: Size, room: Size): Stand {
  const reach = (drawn: number, of: number) => Math.max(0, (drawn - of) / 2);
  const [x, y] = [reach(fit.width * at.scale, room.width), reach(fit.height * at.scale, room.height)];
  // `+ 0`: never the -0 that clamping to nothing gives.
  return { scale: at.scale, x: Math.max(-x, Math.min(x, at.x)) + 0, y: Math.max(-y, Math.min(y, at.y)) + 0 };
}

/** Drawn at `scale` with what was under `point`, counted from the room's middle, still under it. */
export function zoomed(at: Stand, scale: number, point: Point): Stand {
  const by = scale / at.scale;
  return { scale, x: point.x - (point.x - at.x) * by, y: point.y - (point.y - at.y) * by };
}

/** Whether a point is on the picture as it is drawn. */
export const on = (point: Point, at: Stand, fit: Size) => Math.abs(point.x - at.x) <= (fit.width * at.scale) / 2 && Math.abs(point.y - at.y) <= (fit.height * at.scale) / 2;
