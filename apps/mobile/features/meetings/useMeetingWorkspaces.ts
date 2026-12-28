import { useMemo } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { defaultContext } from "../console/nav";
import { useLastPlace } from "../console/useLastPlace";
import type { PastWorkspace } from "./usePastMeetings";

/**
 * Whose meetings a phone's Meetings page lists: the person's own workspace and
 * the one they were last in, which are the two the console's own table asks
 * (`meetingWorkspaces`). The page stands outside the console, so it reads the
 * list of workspaces itself. `null` until that has answered.
 */
export function useMeetingWorkspaces(): readonly PastWorkspace[] | null {
  const spec = useMemo<RequestForQueries>((): RequestForQueries => ({ workspaces: { query: api.functions.workspaces.listMyWorkspaces, args: {} } }), []);
  const answer = useQueries(spec).workspaces as readonly { workspaceId: string; slug: string; role: string }[] | Error | undefined;
  const last = useLastPlace();
  const lastSlug = last?.slug ?? null;
  return useMemo(() => {
    if (answer === undefined || answer instanceof Error) return null;
    const own = defaultContext(answer);
    const there = answer.find((each) => each.slug === lastSlug);
    return [own, there]
      .filter((each): each is NonNullable<typeof each> => each != null)
      .filter((each, i, all) => all.findIndex((other) => other.workspaceId === each.workspaceId) === i)
      .map((each) => ({ id: each.workspaceId, slug: each.slug }));
  }, [answer, lastSlug]);
}
