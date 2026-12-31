/**
 * What an open note's own view holds that its editor's text does not show: a sheet's cell being typed in, or a menu
 * open on one of its rows. A newer version of the note waits for it (`useMacLive.ts`), because the cell would then be
 * written over whatever row has its number now.
 */
let held = 0;
let replaced = 0;

/** Keeps the open note as it is until the answer is called. */
export function holdOpenNote(): () => void {
  held += 1;
  let done = false;
  return () => {
    if (!done) held -= 1;
    done = true;
  };
}
export const openNoteHeld = (): boolean => held > 0;

/** The open note's words were replaced by a newer version, so taking back an earlier change would take that back too. */
export const openNoteReplaced = (): void => void (replaced += 1);
export const timesReplaced = (): number => replaced;
