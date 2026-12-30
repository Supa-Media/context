import { useCallback, useEffect, useState } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { objectFirst, useObjectAccess } from "../../access/useObjectAccess";
import { useSharedPaused } from "./sharedRetry";

const NONE: RequestForQueries = {};
const SEEN: RequestForQueries = { seenAt: { query: api.functions.sharedInbox.sharedSeenAt, args: {} } };
type Marker = { workspaceId: string; seenAt: number | null };

/**
 * Share the inbox's person socket. Let it answer before subscribing to Convex.
 * A null mark means the person has not visited since migration. Keep reading their previous
 * mark until the first object write, so upgrading alone never makes old shares look new.
 */
export function useSharedMarker(personal: string | null | undefined) {
  const paused = useSharedPaused();
  const { served, rows, run } = useObjectAccess<Marker>("person", personal as Id<"workspaces"> | null | undefined, "shared_seen");
  const current = served && personal != null && rows?.workspaceId === personal;
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    setTimedOut(false);
    if (personal === null || current) return;
    const timer = setTimeout(() => setTimedOut(true), 2000);
    return () => clearTimeout(timer);
  }, [personal, current]);

  const waiting = personal !== null && !current && !timedOut;
  const at = current ? rows.seenAt : null;
  const legacy = useQueries(paused || waiting || at !== null ? NONE : SEEN).seenAt;
  const seenAt = at ?? (legacy instanceof Error ? undefined : legacy as number | null | undefined);
  const mark = useMutation(api.functions.sharedInbox.markSharedSeen);
  const markSeen = useCallback(
    () => objectFirst({ served: current, rows: undefined, run }, "mark_shared_seen", {}, () => mark({})),
    [current, run, mark],
  );
  return { seenAt, markSeen: paused || waiting || (at === null && legacy === undefined) ? undefined : markSeen };
}
