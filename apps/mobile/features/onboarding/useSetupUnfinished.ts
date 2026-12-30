import { useMemo } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";
import { accountAnswer, readsFrom } from "../messages/rules";
import { frontDoorSpent } from "./resume";

/**
 * Whether the console's front door would take this owner to finish setting up storage (`resumeAtLogin`), so a page that
 * needs storage can hand them over. It asks everything that gate asks: no binding at all (a failing one, an answer
 * still loading and a failed query are all false), and not asked already, on this sign-in or on the account. Without
 * all of it, handing over only drops somebody on the console with nothing said.
 */
export function useSetupUnfinished(workspaceId: string | null): boolean {
  const spent = frontDoorSpent();
  const spec = useMemo<RequestForQueries>(
    () =>
      workspaceId === null || spent
        ? EMPTY_QUERY_SPEC
        : {
            binding: { query: api.functions.storage.getStorageBinding, args: { workspaceId: workspaceId as Id<"workspaces"> } },
            messages: { query: api.functions.messages.myMessageReads, args: {} },
          },
    [workspaceId, spent],
  );
  const { binding, messages } = useQueries(spec);
  if (spent || binding !== null) return false;
  const answered = accountAnswer(readsFrom(messages), "resume-storage", null, null, Date.now());
  return answered !== undefined && answered !== true;
}
