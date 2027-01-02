import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { AccessRefusal } from "../../access/objectAccess";
import { useObjectAccess } from "../../access/useObjectAccess";

/** Each workspace's newest line this person may know of, and when they last caught up there, as it says itself (`apps/mcp/src/workspaceStore/activityNews.js`). */
type News = readonly { workspaceId: string; at: number | null; seenAt: number | null }[];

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
  const { rows: latest, pending, run } = useObjectAccess<News>("person", own, "activity_news");
  /** What a workspace answered a press with, until the next news says so itself. Later of the two, so neither undoes the other. */
  const [pressed, setPressed] = useState<ReadonlyMap<string, number>>(new Map());
  /*
    A press the object never took (the socket was between connections, or died quietly) is kept and sent when the news
    next arrives: nothing else would ask again, and the dot would stay. It goes with its age, so what landed since the
    press still shows as new.
  */
  const owed = useRef(new Map<string, number>());
  const send = useCallback(
    (workspaceId: string, pressedAt: number) => {
      const kept = owed.current;
      void run("mark_activity_seen", { workspaceId, agoMs: Math.max(0, Date.now() - pressedAt) }).then(
        (answer: unknown) => {
          const at = (answer as { seenAt?: unknown } | null)?.seenAt;
          if (typeof at === "number" && owed.current === kept) setPressed((held) => new Map(held).set(workspaceId, Math.max(at, held.get(workspaceId) ?? 0)));
        },
        (error: unknown) => {
          if (!(error instanceof AccessRefusal) || error.code === "not_served" || error.code === "timeout") kept.set(workspaceId, Math.max(pressedAt, kept.get(workspaceId) ?? 0));
        },
      );
    },
    [run],
  );
  const markSeen = useCallback((workspaceId: string) => send(workspaceId, Date.now()), [send]);
  // A new map, not an emptied one: a press still on its way for the last account lands in the old one.
  useEffect(() => {
    owed.current = new Map();
    setPressed(new Map());
  }, [personal]);
  useEffect(() => {
    if (latest === undefined) return;
    const waiting = [...owed.current];
    owed.current.clear();
    for (const [workspaceId, pressedAt] of waiting) send(workspaceId, pressedAt);
  }, [latest, send]);
  return useMemo(() => {
    const row = (workspaceId: string) => latest?.find((each) => each.workspaceId === workspaceId);
    return {
      seenAt: (workspaceId) => {
        const at = row(workspaceId)?.seenAt ?? undefined;
        return at === undefined ? undefined : Math.max(at, pressed.get(workspaceId) ?? 0);
      },
      newsAt: (workspaceId) => row(workspaceId)?.at ?? undefined,
      settled: latest !== undefined || pending !== true,
      markSeen,
    };
  }, [latest, pending, pressed, markSeen]);
}
