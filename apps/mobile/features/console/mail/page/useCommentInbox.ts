/**
 * The reader's comments for them, for Agent Mail (`commentInbox.ts`), asked of the comments door as the page opens
 * and every `MAIL_REFRESH_MS` after. An item answered here (a reply or a resolve) reads as read at once, before the
 * next ask brings the gateway's word for it. Where the door does not serve comments, there are none and `served` is
 * false, so the page draws the Comments and Subscribed tabs empty rather than failing.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { CommentsAsk } from "../../files/comments/commentsRoute";
import { answered, commentInboxAnswer, type CommentCounts, type CommentInboxItem } from "./commentInbox";
import { MAIL_REFRESH_MS } from "./useMailNotes";

export interface CommentInbox {
  readonly items: readonly CommentInboxItem[];
  readonly counts: CommentCounts;
  readonly served: boolean;
  refresh(): void;
  /** The item at `key` answered here; `resolved` true or false when the answer was a resolve or a reopen. */
  markAnswered(key: string, resolved: boolean | null): void;
}

const NONE: CommentCounts = { total: 0, unread: 0, overdue: 0 };

export function useCommentInbox(ask: CommentsAsk | null): CommentInbox & { take(body: unknown): void } {
  const [items, setItems] = useState<readonly CommentInboxItem[]>([]);
  const [counts, setCounts] = useState<CommentCounts>(NONE);
  const [served, setServed] = useState(false);
  const asking = useRef(0);
  const refresh = useCallback(() => {
    if (ask === null) return;
    const turn = (asking.current += 1);
    void ask({ filter: "all" }).then((body) => {
      if (turn !== asking.current) return;
      const read = commentInboxAnswer(body);
      setServed(read !== null);
      setItems(read?.items ?? []);
      setCounts(read?.counts ?? NONE);
    });
  }, [ask]);
  useEffect(() => {
    refresh();
    if (ask === null) return;
    const timer = setInterval(refresh, MAIL_REFRESH_MS);
    return () => clearInterval(timer);
  }, [ask, refresh]);
  // A Mute or Unsubscribe answers with the list as it is after it.
  const take = useCallback((body: unknown) => {
    const read = commentInboxAnswer(body);
    if (read === null) return;
    asking.current += 1;
    setItems(read.items);
    setCounts(read.counts);
  }, []);
  const markAnswered = useCallback((key: string, resolved: boolean | null) => {
    setItems((was) => {
      const next = answered(was, key, resolved);
      setCounts((tally) => ({ ...tally, unread: next.filter((each) => each.unread && !each.resolved).length }));
      return next;
    });
  }, []);
  return { items, counts, served, refresh, markAnswered, take };
}
