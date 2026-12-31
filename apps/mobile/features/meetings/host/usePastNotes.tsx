import { useLayoutEffect, useState, type ReactElement } from "react";
import type { PastMeeting } from "../pastMeetings";
import { usePastMeetings, type PastWorkspace } from "../usePastMeetings";

const NO_NOTES: readonly PastMeeting[] = [];

/**
 * The meeting notes of these workspaces, and what reads them, for the page to draw. The demo has no server to ask, so the
 * read is a part of its own that comes when there are workspaces: the page round it stays as it was, with whatever was
 * asked on it. Null while the server has not answered.
 */
export function usePastNotes(from: readonly PastWorkspace[] | null): [readonly PastMeeting[] | null, ReactElement | null] {
  const [listed, setListed] = useState<readonly PastMeeting[] | null>(null);
  return from === null || from.length === 0 ? [NO_NOTES, null] : [listed, <Read key="notes" from={from} onListed={setListed} />];
}

function Read({ from, onListed }: { from: readonly PastWorkspace[]; onListed: (notes: readonly PastMeeting[] | null) => void }): null {
  const notes = usePastMeetings(from);
  // Before the page is painted, so what is already known is there at once.
  useLayoutEffect(() => onListed(notes), [notes, onListed]);
  return null;
}
