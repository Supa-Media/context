/**
 * The app's half of the live-mock protocol: what it sends the sandbox, and the
 * only messages it believes back (`docs/decisions/app-and-console/live-mocks.md`).
 *
 * The other half is `infra/embed-sandbox/src/frame.js`. Once a mock is written
 * into the frame, everything there is the mock's, the frame's own script
 * included, so nothing here trusts a message for being well-behaved: it must
 * come from that frame's window, with the sandbox's opaque origin (`"null"`),
 * in a shape this file lists, and every number in it is clamped.
 *
 * Pinned comments (part 3b) add one more `type` to `FROM_FRAME` and its parse,
 * and nothing else moves.
 */

export const PROTOCOL = 1;
export const PREFIX = "context-embed:";
/** The shell's path on the sandbox Worker. */
export const FRAME_PATH = "/v1/frame";

/** Heights a mock may ask for, in CSS pixels; outside them it is clamped. */
export const MIN_HEIGHT = 80;
export const MAX_HEIGHT = 1200;
/** The height a mock is given before it says anything: the design's default, as the still preview had. */
export const DEFAULT_HEIGHT = 620;
/** No heartbeat for this long, and the mock is taken to have hung. */
export const HEARTBEAT_TIMEOUT_MS = 5000;
/** No `ready` from the shell for this long, and the sandbox is taken to be unreachable. */
export const READY_TIMEOUT_MS = 10000;

export type FrameMessage =
  | { type: "ready" }
  | { type: "size"; id: string; height: number }
  | { type: "beat"; id: string };

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The message, if `event` is one this app believes: from `frame` (its window,
 * since the opaque origin names nobody), with origin `"null"`, versioned, of a
 * listed type, and for this mock's `id`. Anything else is `null`, silently.
 */
export function readFrameMessage(
  event: { source: unknown; origin: string; data: unknown },
  frame: unknown,
  id: string,
): FrameMessage | null {
  if (frame === null || frame === undefined || event.source !== frame) return null;
  if (event.origin !== "null") return null;
  const data = event.data;
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  const message = data as Record<string, unknown>;
  if (message.v !== PROTOCOL || typeof message.type !== "string" || !message.type.startsWith(PREFIX)) return null;
  const type = message.type.slice(PREFIX.length);
  if (type === "ready") return { type: "ready" };
  if (message.id !== id) return null;
  if (type === "beat") return { type: "beat", id };
  if (type === "size") {
    const height = message.height;
    if (typeof height !== "number" || !Number.isFinite(height)) return null;
    return { type: "size", id, height: clampHeight(height) };
  }
  return null;
}

/** A height a mock asked for, inside the frame's bounds. */
export function clampHeight(height: number): number {
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(height)));
}

export interface RenderMessage {
  v: number;
  type: string;
  id: string;
  html: string;
  /** The viewer's app theme: `data-theme` on the page's <html>. */
  theme?: "dark" | "light";
  /** Paint the page in the app's colours (a device mock; `plain` keeps the white ground it was drawn on). */
  ground?: boolean;
}

/** What the app posts the shell: the mock, once, with the theme it is drawn in. */
export function renderMessage(id: string, html: string, look: { theme?: "dark" | "light"; ground?: boolean } = {}): RenderMessage {
  if (!ID.test(id)) throw new Error("mock id");
  const message: RenderMessage = { v: PROTOCOL, type: `${PREFIX}render`, id, html };
  if (look.theme !== undefined) message.theme = look.theme;
  if (look.ground !== undefined) message.ground = look.ground;
  return message;
}

/** Told to a running mock when the app's theme changes; the kit sets it on the page (`infra/embed-sandbox/kit`). */
export function themeMessage(theme: "dark" | "light"): { v: number; type: string; theme: "dark" | "light" } {
  return { v: PROTOCOL, type: `${PREFIX}theme`, theme };
}

/** A fresh id for one frame, so a message meant for another mock on the page is not this one's. */
export function newMockId(random: () => number = Math.random): string {
  let id = "m";
  for (let i = 0; i < 16; i += 1) id += Math.floor(random() * 36).toString(36);
  return id;
}

/** Whether a mock that last beat at `lastBeat` has hung at `now`. */
export function hasHung(lastBeat: number, now: number): boolean {
  return now - lastBeat > HEARTBEAT_TIMEOUT_MS;
}

/** The sandbox origin a build names, or `null` for one that is not an https (or local http) origin. */
export function sandboxOrigin(configured: string | undefined | null): string | null {
  if (typeof configured !== "string") return null;
  try {
    const url = new URL(configured);
    const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    if (url.protocol !== "https:" && !local) return null;
    // Never the app's own site: a mock must not share one with the signed-in console.
    if (/(^|\.)context\.lc$/i.test(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}
