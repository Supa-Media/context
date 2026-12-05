/** Types for `mockPins.cjs`; see that file for the format and the reasons. */

import type { CommentChange, CommentThread } from "./comments.cjs";

export interface MockPin {
  thread: CommentThread;
  /** The mock as the note embeds it: `name.html`, or `inline:N`. */
  embed: string;
  /** Fractions of the frame, 0 to 1. */
  x: number;
  y: number;
  /** `mockHash` of the mock when the pin was made. */
  hash: string;
  /** The device the pin was made on; a pin with none written was made on Desktop. */
  viewport: "desktop" | "mobile";
}

export declare const VIEWPORTS: readonly ["desktop", "mobile"];

export declare function mockHash(html: string): string;
export declare function pinEmbedName(name: unknown): string | null;
export declare function parsePins(text: string): MockPin[];
export declare function pinsOn(text: string, embed: string): (MockPin & { number: number })[];
export declare function addPin(
  text: string,
  options: { embed: string; x: number; y: number; hash: string; author: string; body: string; at?: string | Date; id?: string; random?: () => number; viewport?: "desktop" | "mobile" },
): { id: string; changes: CommentChange[]; error?: undefined } | { error: string; id?: undefined; changes?: undefined };
