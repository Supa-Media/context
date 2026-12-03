/**
 * A comment thread shown in the open note, by the margin's card or the phone's sheet (projects/doc-collaboration,
 * part 1d): the comments extension says so here (`extension.ts`), and the browse pane tells the comments door the
 * reader saw it, so the comment email leaves it out (`useThreadReads.ts`). One listener: one note is open at a time. No React here: the iOS guest
 * bundles the extension too, and there nothing listens.
 */

let listener: ((thread: string) => void) | null = null;

/** Listen for threads shown; the returned function stops it, if it is still the listener. */
export function onThreadShown(next: (thread: string) => void): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = null;
  };
}

/** The editor showed thread `id`. */
export function threadShown(id: string): void {
  listener?.(id);
}
