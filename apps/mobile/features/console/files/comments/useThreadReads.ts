/** The browse pane's half of `threadShown.ts`: each thread shown in the open note is told to the comments door as read. */

import { useEffect } from "react";
import { markRead } from "./commentsRoute";
import { onThreadShown } from "./threadShown";
import { useCommentsAsk } from "./useCommentsAsk";

/** Each thread shown in the note at `path` is told to the comments door as read. */
export function useThreadReads(workspaceId: string | null | undefined, slug: string | null | undefined, path: string | null): void {
  const ask = useCommentsAsk(workspaceId, slug);
  useEffect(() => {
    if (ask === null || path === null) return;
    return onThreadShown((thread) => markRead(ask, path, thread));
  }, [ask, path]);
}
