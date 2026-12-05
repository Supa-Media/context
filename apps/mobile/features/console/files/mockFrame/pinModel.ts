/**
 * The pure half of pinned comments on a live mock (part 3b): which pins a mock
 * shows, where a click lands as a pin, and whether the mock changed under one.
 * The format is `packages/shared/src/mockPins.cjs`, shared with the gateway;
 * the DOM is `pins.ts`.
 */

import { mockHash, pinsOn } from "@context/shared/src/mockPins.cjs";

export interface PinView {
  readonly id: string;
  /** From 1, in the order the pins on this mock were made. */
  readonly number: number;
  /** Fractions of the frame, 0 to 1. */
  readonly x: number;
  readonly y: number;
  /** The mock's hash when the pin was made. */
  readonly hash: string;
  readonly author: string;
  readonly at: string;
  readonly text: string;
  /** The device the pin was made on: it shows only there (`device.ts` `pinShows`). */
  readonly viewport: "desktop" | "mobile";
}

/**
 * The open pins on `embed` in the note `text`. A resolved pin leaves the frame
 * and the list, as a resolved thread leaves the margin; numbers stay those of
 * creation, so pin 3 is still 3 after pin 2 is resolved.
 */
export function pinViews(text: string, embed: string): PinView[] {
  return pinsOn(text, embed)
    .filter((pin) => pin.thread.status === "open")
    .map((pin) => {
      const first = pin.thread.events.find((event) => event.kind === "comment");
      return { id: pin.thread.id, number: pin.number, x: pin.x, y: pin.y, hash: pin.hash, author: first?.author ?? "", at: first?.at ?? "", text: first?.text ?? "", viewport: pin.viewport };
    });
}

/** What a widget compares to tell whether its pins changed. */
export function pinsKey(pins: readonly PinView[]): string {
  return pins.map((pin) => `${pin.id}:${pin.number}:${pin.x}:${pin.y}:${pin.hash}:${pin.viewport}:${pin.at}:${pin.author}:${pin.text}`).join("\n");
}

/** Whether the mock was edited since the pin was made. Unknown (no page read yet) is not "changed". */
export function isStale(pin: PinView, currentHash: string | null): boolean {
  return currentHash !== null && currentHash !== pin.hash;
}

/** The hash of the page as this reader sees it, the same function the gateway uses. */
export function pageHash(html: string): string {
  return mockHash(html);
}

/** A click at (clientX, clientY) over a frame drawn at `rect`, as fractions of it, kept on the frame. */
export function pinPoint(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
  const clamp = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;
  return {
    x: rect.width > 0 ? clamp((clientX - rect.left) / rect.width) : 0,
    y: rect.height > 0 ? clamp((clientY - rect.top) / rect.height) : 0,
  };
}
