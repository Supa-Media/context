/**
 * A link's new note (SUPA-416). Its first save is kept in the queue before it is sent, with the time of the press, so
 * leaving or reloading while the network holds it loses nothing. Every send carries that time, and the server makes
 * the note once for it (`apps/mcp/src/workspaceStore/linkedCreate.js`).
 */

import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";

/**
 * How long an untouched press is still sent. A note is erased for good only after 30 days in the trash, so a press
 * older than this is dropped rather than risk bringing an erased note back. Typed words are never dropped.
 */
export const LINKED_UNTOUCHED_MS = 29 * 24 * 60 * 60 * 1000;

/** What a note named by a link starts as (`useNoteCreate.ts` `seedFor`): its name as its title. */
export function linkedSeed(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return `# ${withoutTextExtension(name)}\n\n`;
}

export function isUntouchedLink(path: string, text: string): boolean {
  return text === linkedSeed(path);
}

/**
 * Whether a press in `folder` saves as before, because the once-only create doesn't write there: Tex's folder, and one
 * that is shared with a group, as far as the listings on screen say. The nearest listed folder
 * answers, since a folder's rule covers what is under it.
 */
export function savedAsBefore(listings: Record<string, { folderDefault?: string } | undefined>, folder: string): boolean {
  if (/^tex(\/|$)/i.test(folder)) return true;
  for (let at = folder; ; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) {
    const known = listings[at]?.folderDefault;
    if (known !== undefined) return known.startsWith("@");
    if (at === "") return false;
  }
}

/*
  Presses this page is sending right now. The queue holds them for the page that may not live to hear the answer, so
  until then nothing else here sends them or shows them as waiting. In memory on purpose: after a reload they are
  ordinary waiting saves.
*/
const sending = new Set<number>();

export const linkedSending = {
  add: (pressedAt: number) => void sending.add(pressedAt),
  delete: (pressedAt: number) => void sending.delete(pressedAt),
  has: (pressedAt: number | undefined) => pressedAt !== undefined && sending.has(pressedAt),
  /** What a reload does to this: for a test that stands one in. */
  reload: () => sending.clear(),
};
