/**
 * Subscribe to comments on the open note (projects/doc-collaboration, part 1): the bell in the note's icon row. On,
 * every new thread on the doc comes to the reader's Agent Mail; off, only what is for them. Through the comments door
 * (`commentsRoute.ts`), which an agent reaches as `write { action: "comment", args: { action: "subscribe" } }`.
 *
 * Null, and the bell not drawn, until the door says where the reader stands (`subscriptions`, the paths they follow):
 * a bell that might show off while it is on would be a control that lies.
 */

import { useCallback, useEffect, useState } from "react";
import { follow, type CommentsAsk } from "./commentsRoute";
import { useCommentsAsk } from "./useCommentsAsk";

export interface NoteSubscription {
  readonly on: boolean;
  toggle(): void;
}

export const SUBSCRIBED_NOTICE = "You'll get new threads on this doc.";
export const UNSUBSCRIBED_NOTICE = "You won't get new threads on this doc.";

/** Whether the door's answer says the reader follows `path`, or null where it does not say. */
export function subscribedTo(answer: unknown, path: string): boolean | null {
  const list = answer !== null && typeof answer === "object" ? (answer as { subscriptions?: unknown }).subscriptions : undefined;
  return Array.isArray(list) ? list.includes(path) : null;
}

async function standing(ask: CommentsAsk, path: string): Promise<boolean | null> {
  return subscribedTo(await ask({ filter: "mail" }), path);
}

export function useNoteSubscription(workspaceId: string | null | undefined, slug: string | null | undefined, path: string | null, say: (notice: string) => void): NoteSubscription | null {
  const ask = useCommentsAsk(workspaceId, slug);
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    setOn(null);
    if (ask === null || path === null) return;
    let live = true;
    void standing(ask, path).then((answer) => {
      if (live) setOn(answer);
    });
    return () => {
      live = false;
    };
  }, [ask, path]);
  const toggle = useCallback(() => {
    if (ask === null || path === null || on === null) return;
    const next = !on;
    void follow(ask, path, next ? "subscribe" : "unsubscribe").then(({ ok }) => {
      if (!ok) return say("Couldn't change that just now.");
      setOn(next);
      say(next ? SUBSCRIBED_NOTICE : UNSUBSCRIBED_NOTICE);
    });
  }, [ask, path, on, say]);
  return on === null ? null : { on, toggle };
}
