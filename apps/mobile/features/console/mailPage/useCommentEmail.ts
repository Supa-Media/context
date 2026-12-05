/**
 * "Email me unread comments", the reader's own comment email in this workspace (projects/doc-collaboration, part 1d):
 * read back from the comments door as Agent Mail opens, and turned on or off there with the device's time zone for the
 * quiet hours (`commentsRoute.ts`). An agent does the same through `write { action: "comment" }`.
 *
 * Null, and no toggle drawn, until the door says where the reader stands: a gateway without the email never shows one.
 * A change shows at once and goes back if the door did not take it.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { deviceTimeZone, emailOn, type CommentsAsk } from "../files/comments/commentsRoute";

export interface CommentEmail {
  readonly on: boolean;
  toggle(): void;
}

export function useCommentEmail(ask: CommentsAsk | null): CommentEmail | null {
  const [on, setOn] = useState<boolean | null>(null);
  const turn = useRef(0);
  useEffect(() => {
    setOn(null);
    if (ask === null) return;
    const mine = (turn.current += 1);
    void ask({ filter: "mail", email: {} }).then((answer) => {
      if (mine === turn.current) setOn(emailOn(answer));
    });
  }, [ask]);
  const toggle = useCallback(() => {
    if (ask === null || on === null) return;
    const next = !on;
    const mine = (turn.current += 1);
    setOn(next);
    const timeZone = deviceTimeZone();
    void ask({ filter: "mail", email: { enabled: next, ...(timeZone === undefined ? {} : { timeZone }) } }).then((answer) => {
      if (mine === turn.current && emailOn(answer) !== next) setOn(!next);
    });
  }, [ask, on]);
  return on === null ? null : { on, toggle };
}
