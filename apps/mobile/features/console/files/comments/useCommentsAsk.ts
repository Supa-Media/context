/** The comments door for one workspace with the console grant (`commentsRoute.ts`), or null where none is reachable. */

import { useMemo, useRef } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../placeholderData";
import { commentsAsk, commentsUrl, type CommentsAsk } from "./commentsRoute";

/** A fixture's pretend door, in place of the gateway (`features/e2e/`). */
let fixtureAsk: CommentsAsk | null = null;
export function setCommentsAskFixture(ask: CommentsAsk | null): void {
  fixtureAsk = ask;
}

export function useCommentsAsk(workspaceId: string | null | undefined, slug: string | null | undefined): CommentsAsk | null {
  // Held in a ref, as the mail page holds it: a new grant function must not make a new door and ask again.
  const latest = useConsoleGrant();
  const grant = useRef(latest);
  grant.current = latest;
  return useMemo(() => {
    if (fixtureAsk !== null) return fixtureAsk;
    const url = commentsUrl(MCP_ENDPOINT, slug);
    if (url === null || !workspaceId) return null;
    const id = workspaceId as Id<"workspaces">;
    return commentsAsk(url, workspaceId, async (refresh) => (await grant.current({ workspaceId: id }, refresh)).accessToken);
  }, [workspaceId, slug]);
}
