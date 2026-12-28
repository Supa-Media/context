/**
 * Which contexts a moved head syncs, and how soon: kept out of React so the
 * rule can be tested.
 *
 * A context's head moves whenever anything a reader may see changes there
 * (`useNodeFeed.ts`). `useMirrorSync` used to answer every move with a pass
 * over **every** context, at once. A workspace served by its object gave no
 * change-log cursor on the device's road then (`gatewayTree.ts` says what it
 * gives now), so each of those passes listed its whole tree again and rewrote the device's index: measured
 * on 2026-12-23 against a copy the size of @supa, 6.6 MB of listing and about
 * 0.3 s of work per pass, and in production the busiest connections walked
 * @supa again about every six seconds, because bots write there all day.
 *
 * So a move syncs **the context whose head moved**, and no more often than
 * `FEED_PASS_FLOOR_MS`. The last move is never dropped: one that lands inside
 * the floor runs when the floor ends. A browser tab's walk has had the same
 * kind of floor since 2026-12-13 (`TREE_SIGNAL_FLOOR_MS`), and the two are the
 * same five minutes since 2026-12-24: at a minute, bots writing all day still
 * made each open app list the whole tree every minute (SUPA-203).
 *
 * The tree signal's refresh waits here too (`moved`): on a device it used to
 * list the open context at once, however recently it had been listed.
 *
 * What is not held back: the folders on screen are live from the server
 * (`useLiveTree`), an open note is read from the server, opening a context
 * lists it at once (`onMirrorRefreshRequest`), and a project folder's notes
 * are fetched as it opens (`folderFreshener.ts`), mount, reconnecting and the
 * foreground pass at once, and a person's own change lists at once
 * (`RefreshRequest.own`). What a floor can delay is other people's changes in
 * the device's copy: Home's list, the switcher and the saved bodies. Losing a
 * note is not one of them: those passes have a floor of their own
 * (`PROMPT_FLOOR_MS`).
 */

/** The least time between two passes of one context that start only because something changed there. */
export const FEED_PASS_FLOOR_MS = 5 * 60_000;

/**
 * The same for a change to what this person may see (a share taken back, a note made private, a group left), whose
 * saved copy must leave the device sooner. Also for every change where the head cannot tell the two apart
 * (`objectHeads.ts` `accessOf`): the wait both had before the longer floor (SUPA-203).
 */
export const PROMPT_FLOOR_MS = 60_000;

/** How long after an ask the object did not answer it is made again. Its own number: a longer floor must not slow a retry. */
export const UNANSWERED_RETRY_MS = 60_000;

export interface FeedPasses {
  /** The feed as it stands now. Schedules a pass for each context whose head is new or moved. */
  heads(feed: ReadonlyMap<string, string>): void;
  /** The tree signal said something changed there: a pass, once the floor allows. */
  moved(workspaceId: string): void;
  /** A pass of these contexts started for another reason (mount, foreground, the interval): they are current. */
  passed(workspaceIds: Iterable<string>): void;
  /** The object did not answer what changed there: ask again `UNANSWERED_RETRY_MS` from now, whether or not its head moves. */
  unanswered(workspaceId: string): void;
  /** Drop every scheduled pass: the hook unmounted. */
  stop(): void;
}

export function feedPasses(options: {
  now: () => number;
  /** Sync these contexts now. */
  run: (workspaceIds: string[]) => void;
  schedule: (fn: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  floorMs?: number;
  /** Whether only this context's own pass answers for its moved head, so one made for another reason leaves it due. */
  owed?: (workspaceId: string) => boolean;
  /** Whether a moved head of this context waits for no floor at all. */
  atOnce?: (workspaceId: string) => boolean;
}): FeedPasses {
  const floor = options.floorMs ?? FEED_PASS_FLOOR_MS;
  /** The head each context was last seen at. */
  const seen = new Map<string, string>();
  /** Contexts whose head moved since their last pass started. */
  const due = new Set<string>();
  /** When each context's last pass started. */
  const startedAt = new Map<string, number>();
  let timer: unknown = null;

  const settle = () => {
    if (timer !== null) options.cancel(timer);
    timer = null;
    const now = options.now();
    const ready: string[] = [];
    let soonest = Infinity;
    for (const workspaceId of due) {
      const wait = (startedAt.get(workspaceId) ?? -Infinity) + floor - now;
      if (wait <= 0) ready.push(workspaceId);
      else soonest = Math.min(soonest, wait);
    }
    for (const workspaceId of ready) {
      due.delete(workspaceId);
      startedAt.set(workspaceId, now);
    }
    if (soonest !== Infinity) timer = options.schedule(settle, soonest);
    if (ready.length > 0) options.run(ready);
  };

  return {
    heads(feed) {
      let moved = false;
      for (const [workspaceId, head] of feed) {
        if (seen.get(workspaceId) === head) continue;
        if (seen.has(workspaceId) && options.atOnce?.(workspaceId) === true) startedAt.delete(workspaceId);
        seen.set(workspaceId, head);
        due.add(workspaceId);
        moved = true;
      }
      // A context that left the feed is not synced from it, and a head it comes back with is new.
      for (const workspaceId of [...seen.keys()]) {
        if (feed.has(workspaceId)) continue;
        seen.delete(workspaceId);
        due.delete(workspaceId);
      }
      if (moved) settle();
    },
    moved(workspaceId) {
      due.add(workspaceId);
      settle();
    },
    passed(workspaceIds) {
      const now = options.now();
      for (const workspaceId of workspaceIds) {
        if (due.has(workspaceId) && options.owed?.(workspaceId) === true) continue;
        startedAt.set(workspaceId, now);
        due.delete(workspaceId);
      }
    },
    unanswered(workspaceId) {
      startedAt.set(workspaceId, options.now() - floor + UNANSWERED_RETRY_MS);
      due.add(workspaceId);
      settle();
    },
    stop() {
      if (timer !== null) options.cancel(timer);
      timer = null;
      due.clear();
    },
  };
}
