import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { AccessRefusal } from "../../access/objectAccess";
import { useObjectAccess } from "../../access/useObjectAccess";

/** One workspace's newest line this person may know of (`apps/mcp/src/workspaceStore/activityNews.js`). */
type News = readonly { workspaceId: string; at: number | null }[];
/** When they last caught up with each; `since` stands for a workspace with no mark. */
type Seen = { since: number; seen: Record<string, number> };

export interface ActivitySeen {
  /** Epoch ms; `undefined` until the marks are known, and nothing is called new before then. */
  seenAt: (workspaceId: string) => number | undefined;
  /** When it last had news, or `undefined` where nobody said. */
  newsAt: (workspaceId: string) => number | undefined;
  /** The marks are known, or are not coming. */
  settled: boolean;
  markSeen: (workspaceId: string) => void;
}

/**
 * When this person last caught up with each of their workspaces, and when each last had news: the dot on another
 * workspace's mark and the unread line in this one. Both come over the person's own access socket, which every screen
 * shares; it opens again every few minutes, which is how often the news is asked again.
 *
 * Where they do not answer, nothing is drawn as new: a mark nobody can put out is worse than none.
 */
export function useActivitySeen(personal: string | null): ActivitySeen {
  const own = personal as Id<"workspaces"> | null;
  const marks = useObjectAccess<Seen>("person", own, "activity_seen");
  const news = useObjectAccess<News>("person", own, "activity_news");
  const held = marks.rows;
  const latest = news.rows;
  const { run } = marks;
  /*
    A press the object never took (the socket was between connections, or died quietly) is kept and sent when the marks
    next arrive: nothing else would ask again, and the dot would stay. It goes with its age, so what landed since the
    press still shows as new.
  */
  const owed = useRef(new Map<string, number>());
  const send = useCallback(
    (workspaceId: string, pressedAt: number) => {
      const kept = owed.current;
      void run("mark_activity_seen", { workspaceId, agoMs: Math.max(0, Date.now() - pressedAt) }).catch((error: unknown) => {
        if (!(error instanceof AccessRefusal) || error.code === "not_served" || error.code === "timeout") kept.set(workspaceId, pressedAt);
      });
    },
    [run],
  );
  const markSeen = useCallback((workspaceId: string) => send(workspaceId, Date.now()), [send]);
  // A new map, not an emptied one: a press still on its way for the last account lands in the old one.
  useEffect(() => {
    owed.current = new Map();
  }, [personal]);
  useEffect(() => {
    if (held === undefined) return;
    const waiting = [...owed.current];
    owed.current.clear();
    for (const [workspaceId, pressedAt] of waiting) send(workspaceId, pressedAt);
  }, [held, send]);
  return useMemo(
    () => ({
      seenAt: (workspaceId) => (held === undefined ? undefined : Object.hasOwn(held.seen, workspaceId) ? held.seen[workspaceId] : held.since),
      newsAt: (workspaceId) => latest?.find((row) => row.workspaceId === workspaceId)?.at ?? undefined,
      settled: held !== undefined || marks.pending !== true,
      markSeen,
    }),
    [held, latest, marks.pending, markSeen],
  );
}
