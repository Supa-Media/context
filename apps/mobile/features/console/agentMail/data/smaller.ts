/**
 * Big pictures waiting to be made smaller in the phone app, which has no canvas of its own. The message box draws the
 * page that does it (`parts/PictureShrinker.tsx`). A picture whose box is put away waits here for the next one.
 */

import type { OnPhone } from "./attachments";

export interface ToShrink {
  readonly file: OnPhone;
  /** The smaller copy, or null when it could not be made. */
  readonly done: (smaller: OnPhone | null) => void;
}

const waiting: ToShrink[] = [];
const ears = new Set<() => void>();
const tell = () => [...ears].forEach((hear) => hear());

export function makeSmaller(file: OnPhone): Promise<OnPhone | null> {
  return new Promise((done) => {
    waiting.push({ file, done });
    tell();
  });
}
/** The next one, for whoever asks first. */
export const takeNext = (): ToShrink | null => waiting.shift() ?? null;
/** Not finished here: first in line for the next box. */
export function putBack(job: ToShrink) {
  waiting.unshift(job);
  tell();
}
export function onWaiting(hear: () => void) {
  ears.add(hear);
  return () => void ears.delete(hear);
}
