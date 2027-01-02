import { useCallback, useEffect, useMemo, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useObjectAccess } from "../../access/useObjectAccess";

/** One workspace's newest line this person may know of (`apps/mcp/src/workspaceStore/activityNews.js`). */
type News = readonly { workspaceId: string; at: number | null }[];
/** When they last caught up with each; `since` stands for a workspace with no mark. */
type Seen = { since: number; seen: Record<string, number> };

/** How long the lists wait for the marks before drawing everything as read. */
const MARK_WAIT_MS = 4_000;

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
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    const timer = setTimeout(() => setLate(true), MARK_WAIT_MS);
    return () => clearTimeout(timer);
  }, [personal]);

  const held = marks.rows;
  const latest = news.rows;
  const { run } = marks;
  const markSeen = useCallback(
    (workspaceId: string) => {
      // Catching up is a convenience. A failed mark leaves the dot where it was, and the next press corrects it.
      void run("mark_activity_seen", { workspaceId }).catch(() => {});
    },
    [run],
  );
  return useMemo(
    () => ({
      seenAt: (workspaceId) => (held === undefined ? undefined : Object.hasOwn(held.seen, workspaceId) ? held.seen[workspaceId] : held.since),
      newsAt: (workspaceId) => latest?.find((row) => row.workspaceId === workspaceId)?.at ?? undefined,
      settled: held !== undefined || late,
      markSeen,
    }),
    [held, latest, late, markSeen],
  );
}
