/**
 * The open note's editor, for what stands beside the note rather than inside it: the phone's note menu and its tools
 * drawer. The browser's editor says what it can do here while it is mounted (`liveEditorWeb/reach.ts`). The app's
 * editor lives in a web view of its own and says nothing, so whoever asks has to manage with `null`.
 */
import { useSyncExternalStore } from "react";

export interface NoteHeading {
  text: string;
  /** 1 to 6, as written. */
  level: number;
  /** Where its line starts in the editor's text. */
  at: number;
}

export interface EditorReach {
  find: () => void;
  headings: () => NoteHeading[];
  goTo: (at: number) => void;
  /** Reply to a thread, as its own sheet would: Tex hears one that names it. Why not, or `null`. */
  reply: (thread: string, body: string) => string | null;
  resolve: (thread: string) => string | null;
}

let reach: EditorReach | null = null;
const listeners = new Set<() => void>();

/** Say what the mounted editor can do; the answer takes it back, unless another editor has since spoken. */
export function offerReach(next: EditorReach): () => void {
  reach = next;
  for (const listener of [...listeners]) listener();
  return () => {
    if (reach !== next) return;
    reach = null;
    for (const listener of [...listeners]) listener();
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const now = () => reach;

export function useEditorReach(): EditorReach | null {
  return useSyncExternalStore(subscribe, now, now);
}

/*
  Where a pressed highlight opens its comments. On most screens that is the editor's own card or sheet; the phone shell
  has a drawer for them, and takes the press instead while it is drawn.
*/
let taker: ((thread: string) => void) | null = null;

export function takeThreads(open: (thread: string) => void): () => void {
  taker = open;
  return () => {
    if (taker === open) taker = null;
  };
}

/** Hand a pressed thread to whoever takes them; false when nobody does. */
export function openThreadElsewhere(thread: string): boolean {
  if (taker === null) return false;
  taker(thread);
  return true;
}

export const threadsTaken = (): boolean => taker !== null;

/*
  Where the find bar is drawn when the page has a place for it outside the note. The phone shell has one below its top
  keys; elsewhere there is none, and the bar sits over the note's own corner.
*/
let under: HTMLElement | null = null;

/** Offer the place; the answer takes it back, unless another has since been offered. */
export function offerFindPlace(place: HTMLElement): () => void {
  under = place;
  return () => {
    if (under === place) under = null;
  };
}

export const findPlace = (): HTMLElement | null => under;
