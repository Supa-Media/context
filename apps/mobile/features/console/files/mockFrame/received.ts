/**
 * Whether a note's mocks are always drawn still: a note that was received, not
 * written by somebody in the workspace. A capture of an email is the one that
 * matters, and any other note marked as holding outside words is treated the
 * same.
 *
 * Two marks, and either is enough: the front matter's `trust: untrusted`, which
 * every note Context makes from mail or chat carries
 * (`infra/email-worker/src/note.ts`, `packages/communications/src/note.js`), and
 * the marker those notes put around the outside words, which stays when the
 * front matter is edited away or not shown. A sender who writes a mark
 * themselves only makes their own note still.
 */

import { frontmatterRange } from "../livePreview/frontmatter";

/** `FENCE_MARKER` in those two files, neither of which the app imports; `receivedMocks.test.ts` holds them together. */
export const RECEIVED_MARKERS = ["context:untrusted-inbound-email", "context:untrusted-communication"];

const UNTRUSTED = /^trust:[ \t]*(["']?)untrusted\1[ \t]*$/im;

export function drawnStill(text: string): boolean {
  if (RECEIVED_MARKERS.some((marker) => text.includes(marker))) return true;
  const front = frontmatterRange(text);
  return front !== null && UNTRUSTED.test(text.slice(0, front.to));
}
