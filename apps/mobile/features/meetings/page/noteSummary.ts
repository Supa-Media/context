import { useEffect, useSyncExternalStore } from "react";
import type { MeetingSummary } from "../useMeetingSummary";

/**
 * The open note's meeting summary, for the phone's ••• menu: the console draws
 * that menu above the note, and the note is what knows whether it is a meeting
 * and can ask for the summary again. Said while the note is on screen
 * (`MeetingNoteFrame`), the way the editor says what it can do
 * (`files/editorReach.ts`).
 */
export interface NoteSummary {
  readonly path: string;
  readonly pending: boolean;
  redo(): void;
}

let offered: NoteSummary | null = null;
const listeners = new Set<() => void>();

function offer(next: NoteSummary | null): void {
  offered = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const current = () => offered;

/** The summary of the note at `path`, or `null` when what is open is not that note or not a meeting. */
export function useNoteSummary(path: string): NoteSummary | null {
  const summary = useSyncExternalStore(subscribe, current, current);
  return summary?.path === path ? summary : null;
}

export function useOffersNoteSummary(path: string | null, summary: MeetingSummary | undefined, allowed: boolean): void {
  const asks = allowed && path !== null && summary?.isMeeting === true;
  const pending = summary?.pending === true;
  const redo = summary?.redo;
  useEffect(() => {
    if (!asks || path === null || redo === undefined) return undefined;
    const mine: NoteSummary = { path, pending, redo: () => redo() };
    offer(mine);
    return () => {
      if (offered === mine) offer(null);
    };
    // `redo` is a new function on every render and always asks for the note it was made for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asks, path, pending]);
}
