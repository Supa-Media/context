/**
 * A note being opened goes first: reads that only fill in around it (folder
 * previews, the notes a list shows) wait until it is on screen.
 *
 * Dev, 2026-12-21: a note opened from a link took about 10 s on a phone. A
 * trace at phone speed showed the note's own read taking 1.3 s instead of
 * 0.3 s, because about twenty folder and list reads left at the same moment
 * and shared the phone's few connections with it. Nothing waits longer than
 * `NOTE_FIRST_MAX_MS`, so a stuck read never holds a page back for good.
 */

/** The longest anything waits for a note to open. */
export const NOTE_FIRST_MAX_MS = 3_000;

let opening = 0;
let waiting: (() => void)[] = [];

function release(): void {
  const ready = waiting;
  waiting = [];
  for (const go of ready) go();
}

/** A note has started opening; call what this answers once it has opened, or failed to. Safe to call twice. */
export function noteOpening(): () => void {
  opening += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    opening -= 1;
    if (opening === 0) release();
  };
}

/** Resolves at once when no note is opening; otherwise once none is, or after `maxMs`. */
export function afterNoteOpens(maxMs: number = NOTE_FIRST_MAX_MS): Promise<void> {
  if (opening === 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const go = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(go, maxMs);
    waiting.push(go);
  });
}
