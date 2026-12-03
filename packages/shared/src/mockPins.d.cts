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
}

export declare function mockHash(html: string): string;
export declare function pinEmbedName(name: unknown): string | null;
export declare function parsePins(text: string): MockPin[];
export declare function pinsOn(text: string, embed: string): (MockPin & { number: number })[];
export declare function addPin(
  text: string,
  options: { embed: string; x: number; y: number; hash: string; author: string; body: string; at?: string | Date; id?: string; random?: () => number },
): { id: string; changes: CommentChange[]; error?: undefined } | { error: string; id?: undefined; changes?: undefined };
