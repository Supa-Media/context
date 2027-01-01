import { useMemo } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { ownPersonalContext } from "../console/identity";
import { defaultContext } from "../console/nav";
import { useLastPlace } from "../console/useLastPlace";
import type { PastWorkspace } from "./usePastMeetings";

export interface MeetingWorkspaces {
  readonly from: readonly PastWorkspace[];
  /** Every other one they belong to, for finding one meeting wherever it was filed. */
  readonly others: readonly PastWorkspace[];
  /** The person's own, where every meeting is filed, and the one the console opens on. */
  readonly ownId: string | null;
  readonly openId: string | null;
}

/**
 * Whose meetings a phone's Meetings page lists: the person's own workspace and
 * the one they were last in, which are the two the console's own table asks
 * (`meetingWorkspaces`). The page stands outside the console, so it reads the
 * list of workspaces itself. `null` until that has answered, and until this
 * device has said which one the person was last in (`useLastPlace`).
 */
export function useMeetingWorkspaces(): MeetingWorkspaces | null {
  const spec = useMemo<RequestForQueries>((): RequestForQueries => ({ workspaces: { query: api.functions.workspaces.listMyWorkspaces, args: {} } }), []);
  const answer = useQueries(spec).workspaces as readonly { workspaceId: string; slug: string; kind: string; role: string }[] | Error | undefined;
  const last = useLastPlace();
  const asking = last === undefined;
  const lastSlug = last?.slug ?? null;
  return useMemo(() => {
    if (answer === undefined || asking || answer instanceof Error) return null;
    const own = defaultContext(answer);
    const there = answer.find((each) => each.slug === lastSlug);
    const from = [own, there]
      .filter((each): each is NonNullable<typeof each> => each != null)
      .filter((each, i, all) => all.findIndex((other) => other.workspaceId === each.workspaceId) === i)
      .map((each) => ({ id: each.workspaceId, slug: each.slug }));
    const others = answer.filter((each) => !from.some(({ id }) => id === each.workspaceId)).map((each) => ({ id: each.workspaceId, slug: each.slug }));
    return { from, others, ownId: ownPersonalContext(answer)?.workspaceId ?? null, openId: (there ?? own)?.workspaceId ?? null };
  }, [answer, asking, lastSlug]);
}
