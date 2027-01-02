import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import type { ActivitySeen } from "./useActivitySeen";
import {
  shouldCatchUp,
  unseenCount,
  unseenNotePaths,
  type ActivityEntry,
  type ActivityView,
} from "./activity";

export type { ActivityView } from "./activity";

/**
 * `activity.md`, bound to the control plane.
 *
 * With the marks beside it, the only part of this feature that knows a server exists. Everything else
 * takes an `ActivityView` and can be rendered, and tested, without one.
 *
 * ## One fetch, one subscription, and they are different things
 *
 * The **entries** come from an action, because they come from the bucket:
 * actions do not re-run when something changes, so they are fetched on arrival
 * and re-fetched when the console says something was written. The **marker** —
 * when this person last caught up — comes over the access socket with the news,
 * moves as soon as the workspace has taken a press, and reaches their other
 * devices within a few minutes (`useActivitySeen`).
 *
 * Mixing the two is what makes this affordable: no polling, no subscription
 * over a file, and the list is at most one small read per visit.
 */


const NONE: ReadonlySet<string> = new Set();

/** `MAX_ENTRIES` in `packages/shared/src/activity.cjs`: everything `activity.md` keeps. */
const ACTIVITY_LINES = 400;

export function useActivity(
  workspaceId: Id<"workspaces"> | null,
  /**
   * The reader's own `@name`, so their own console edits are not news to them.
   *
   * `null` where the console has not resolved one — an account with no
   * personal context, or a first paint. The cost of not knowing is one line
   * that reads as unread until they look, which is the safe direction.
   */
  me: string | null,
  /** When this person last caught up with each workspace (`useActivitySeen`). */
  marks: ActivitySeen,
): ActivityView {
  const list = useAction(api.functions.files.listActivity);
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [read, setLoaded] = useState(false);
  const [nonce, setNonce] = useState(0);

  const known = workspaceId === null ? undefined : marks.seenAt(workspaceId);
  /*
    Nothing is counted until the marker is known too, or every line would read as new for a moment. Where it never
    comes, the newest line is taken as read.
  */
  const loaded = read && marks.settled;
  const seenAt = loaded && known === undefined ? Date.parse(entries[0]?.at ?? "") || 0 : (known ?? null);

  /**
   * The workspace the entries in state belong to.
   *
   * Without it, switching contexts draws the previous one's activity for the
   * frame before the new fetch lands — which is somebody else's list of paths
   * on screen. It is cleared synchronously on the switch rather than waiting
   * for the fetch to answer.
   */
  const shown = useRef<string | null>(null);
  if (shown.current !== (workspaceId ?? null)) {
    shown.current = workspaceId ?? null;
    if (entries.length) setEntries([]);
    if (read) setLoaded(false);
  }

  useEffect(() => {
    if (workspaceId === null) return;
    let live = true;
    // Every line the file keeps, not the server's default fifty: the phone's
    // Notes page dates what you wrote by them, and fifty lines of agents' work
    // is a day or two (owner, 2026-10-30: "why don't i see previous 30 days?").
    void list({ workspaceId, limit: ACTIVITY_LINES })
      .then((result) => {
        // The guard is the switch, not the unmount: an answer for the context
        // somebody just left must not be painted into the one they are in.
        if (!live || shown.current !== workspaceId) return;
        setEntries(result as ActivityEntry[]);
        setLoaded(true);
      })
      .catch(() => {
        // A context with no binding, a bucket that did not answer, a member
        // whose access was revoked mid-session. The list is empty and the foot
        // line falls back to the note count — no error furniture for a feature
        // nobody asked to see.
        if (!live || shown.current !== workspaceId) return;
        setEntries([]);
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [list, workspaceId, nonce]);

  const mark = marks.markSeen;
  const refresh = useCallback(() => setNonce((value) => value + 1), []);
  const markSeen = useCallback(() => {
    if (workspaceId === null) return;
    mark(workspaceId);
  }, [mark, workspaceId]);

  /*
    BEING HERE, WITH NOTHING NEW, IS CATCHING UP.

    For the dot on this context's mark elsewhere, which is drawn from one
    timestamp and cannot know who wrote the line. See `shouldCatchUp` for the
    hole this closes — in short, a person's own console edit would otherwise
    light a dot on their own context that nothing could ever put out.

    `markSeen` is idempotent and forward-only on the server, and the rule only
    fires when the marker is actually behind, so this is at most one mutation
    per visit to a context somebody else has quietly moved.
  */
  const caughtUpWith = useRef<ActivityEntry[] | null>(null);
  useEffect(() => {
    if (!shouldCatchUp(entries, seenAt, loaded, me)) return;
    // Once for what is on screen: a line dated ahead of the clock stays newer than any press, and would be pressed for ever.
    if (caughtUpWith.current === entries) return;
    caughtUpWith.current = entries;
    markSeen();
  }, [entries, seenAt, loaded, me, markSeen]);

  return useMemo(
    () => ({
      entries,
      seenAt,
      unseen: loaded ? unseenCount(entries, seenAt, me) : 0,
      unseenPaths: loaded ? unseenNotePaths(entries, seenAt, me) : NONE,
      loaded,
      me,
      refresh,
      markSeen,
    }),
    [entries, seenAt, me, loaded, refresh, markSeen],
  );
}
