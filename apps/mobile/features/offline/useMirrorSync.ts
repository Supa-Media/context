import { useCallback, useEffect, useMemo, useRef } from "react";
import { AppState } from "react-native";
import { currentEpoch } from "./epoch";
import { readIndex } from "./mirror";
import { neededEtags } from "./mirrorHolds";
import {
  UNAVAILABLE,
  mirrorStatuses,
  publishMirrorStatus,
  statusFromIndex,
} from "./mirrorStatus";
import { deviceFirst } from "./deviceFirst";
import { mirrorSupported } from "./mirrorStore";
import { openSavedCopies } from "./savedCopies";
import {
  onMirrorFolderRequest,
  onMirrorRefreshRequest,
  publishMirrorListed,
  publishMirrorNotesChanged,
  lastMirrorRefreshRequest,
  requestMirrorRefresh,
} from "./mirrorEvents";
import { PROMPT_FLOOR_MS, UNANSWERED_RETRY_MS, feedPasses } from "./feedPasses";
import { accessOf, patientFeed, promptFeed } from "./objectHeads";
import { folderFreshener } from "./folderFreshener";
import { freshenFolder } from "./mirrorFolder";
import { askTreeChanges, holdServerTree, holdTreeBase, keepServerTree, walkServerTree, type LiveTree } from "./serverTree";
import {
  refreshMetadata,
  syncAll,
  type BatchRead,
  type ChangesPage,
  type ManifestPage,
  type MirrorRun,
  type MirrorSyncDeps,
} from "./mirrorSync";
import { isOnlineOnly, keepsBody, loadDownloadChoices, onDownloadChoiceChange } from "./downloadChoice";
import { useReachability } from "./reachability";
import { openStore } from "./store";
import { readForMirror } from "./mirrorReads";
import { changesByRoad, manifestGatewayFirst } from "./gatewayTree";
import { visibilityTierForRole, type VisibilityTier } from "../console/visibility";

/**
 * When the mirror syncs, mounted once for the whole console.
 *
 * `mirrorSync.ts` decides what one sync does; this decides **when** and
 * **for which contexts**:
 *
 *  - **When:** on mount once the device says it is online, when it comes back
 *    online, when the app returns to the foreground, for one context when its
 *    head in the tree's change log moves (`feed`, `useNodeFeed.ts`; at most
 *    once per `FEED_PASS_FLOOR_MS`, `feedPasses.ts`), at once after this
 *    person's own change (`RefreshRequest.own`), and every
 *    `MIRROR_INTERVAL_MS` while it stays there for a context the feed does
 *    not reach. Never while `offline`, and
 *    never on `unknown` either — unlike the queue's drain, which has a person's
 *    typing to deliver, a sync can wait the second it takes the platform to
 *    say, and starting one on a guess is minutes of Convex actions with no
 *    client-side timeout hanging on a socket that is not there.
 *  - **Single flight.** A trigger that lands while a pass is running marks one
 *    more pass to run after it, of the contexts it asked for, rather than
 *    starting a second: two passes over
 *    one context would read every changed note twice on somebody's quota.
 *  - **For which:** the *live* context list and nothing else. A remembered
 *    list is a memory, not an answer (`useLiveConsoleData` makes the same
 *    refusal for the departed purge), and a sync is the thing that prunes.
 *    Each at the clearance `visibilityTierForRole` gives, which is the one
 *    place this app decides it; `unknown` is skipped by `syncContext`.
 *
 * Every Convex call is bounded by a timeout, because `action()` has none and
 * "online" can be wrong — a captive portal, a dead uplink. A timeout is a
 * failed page or batch, which `mirrorSync.ts` already treats as an
 * interrupted, unpruned run.
 */

/** Five minutes while the app is in front of somebody. */
export const MIRROR_INTERVAL_MS = 5 * 60 * 1000;
/** A manifest page is one walk of up to a thousand keys per store page. */
export const MANIFEST_TIMEOUT_MS = 60_000;
/** The least time between two walks of one context's tree in a browser tab. */
export const SERVER_TREE_FLOOR_MS = 15_000;
/**
 * The same, when the Convex tree answered (`nodes`): the folders on screen are
 * live already, so the walk only keeps Home and the switcher current, and a
 * walk per hint of a busy workspace would read its whole tree every second.
 */
export const NODES_TREE_FLOOR_MS = 10_000;
/**
 * The least time between two walks a browser tab makes only because the tree signal said something changed
 * (`RefreshRequest.background`): the folders on screen are live already, so this walk keeps Home, pins and recents
 * current, and on a workspace bots write to all day it would otherwise re-read the whole tree every ten seconds.
 * Opening a context still walks at once.
 */
export const TREE_SIGNAL_FLOOR_MS = 5 * 60 * 1000;
/** Fifty notes, up to four megabytes. */
export const READ_TIMEOUT_MS = 60_000;

export interface MirrorActions {
  syncManifest: (args: {
    workspaceId: string;
    cursor?: string;
    source?: "tree";
  }) => Promise<ManifestPage & { source?: "tree" | "bucket" | "nodes" }>;
  readNotes: (args: { workspaceId: string; paths: string[]; plain?: boolean }) => Promise<{ results: BatchRead[] }>;
  /**
   * A browser tab's tree page from the workspace's object, through the gateway
   * (`gatewayTree.ts`); `null` hands the page to `syncManifest`. Absent: every
   * tab walks the control plane.
   */
  gatewayTree?: (args: { workspaceId: string; cursor?: string; known?: string }) => Promise<ManifestPage | null>;
  /** What changed since the object's marker (`changesThroughGateway`). Rejects when it could not say. Absent: the whole list. */
  gatewayChanges?: (args: { workspaceId: string; marker: string }) => Promise<ChangesPage>;
  /** What changed since a cursor; absent, every sync walks the whole tree. */
  syncTreeChanges?: (args: {
    workspaceId: string;
    since: number;
    after: string;
    privacy: string;
  }) => Promise<ChangesPage>;
}

/** A promise that rejects after `ms`, so a hung action becomes a failed one. */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timed out")), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export function useMirrorSync(options: {
  /** The live list only — `undefined` until it has landed. */
  contexts: readonly { workspaceId: string; role: string | undefined }[] | undefined;
  actions: MirrorActions;
  onSynced?: (runs: MirrorRun[]) => void;
  /**
   * Each context's live head from the tree's change log (`useNodeFeed.ts`).
   * A head that moves is a catch-up now; a context with one needs no timed pass.
   */
  feed?: ReadonlyMap<string, string>;
}): void {
  const reachability = useReachability();
  const epochRef = useRef(currentEpoch());
  const kvRef = useRef<ReturnType<typeof openStore> | null>(null);
  if (kvRef.current === null) kvRef.current = openStore();

  const actionsRef = useRef(options.actions);
  /** Which road the device walk of each context is on (`engine` `manifest`): its cursors are that road's alone. */
  const deviceWalkVia = useRef(new Map<string, "gateway" | "convex">());
  actionsRef.current = options.actions;
  const onSyncedRef = useRef(options.onSynced);
  onSyncedRef.current = options.onSynced;

  /*
    Keyed by ids and roles, not by the array: the list's identity changes on
    every tick of any field on any row, and a rename is not a reason to walk
    somebody's bucket again.
  */
  const key = (options.contexts ?? [])
    .map((context) => `${context.workspaceId}:${visibilityTierForRole(context.role)}`)
    .join(",");
  const targets = useMemo<{ workspaceId: string; tier: VisibilityTier }[]>(
    () =>
      key === ""
        ? []
        : key.split(",").map((pair) => {
            const at = pair.lastIndexOf(":");
            return {
              workspaceId: pair.slice(0, at),
              tier: pair.slice(at + 1) as VisibilityTier,
            };
          }),
    [key],
  );
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const reachabilityRef = useRef(reachability);
  reachabilityRef.current = reachability;

  const feedRef = useRef(options.feed);
  feedRef.current = options.feed;
  /** Nothing asks again once the console is gone. */
  const mounted = useRef(true);
  const running = useRef(false);
  /** What to pass over once the running pass ends: every context, or only these. Null when nothing asked. */
  const again = useRef<"all" | Set<string> | null>(null);
  const syncRef = useRef<(only?: readonly string[]) => void>(() => {});
  /** Made with the hook, not in an effect, so the mount's own pass is counted by it (`passed`). */
  const passesRef = useRef<ReturnType<typeof feedPasses> | null>(null);
  if (passesRef.current === null) {
    passesRef.current = feedPasses({
      now: () => Date.now(),
      run: (workspaceIds) => syncRef.current(workspaceIds),
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
  }
  /**
   * The passes that do not wait the long floor (`PROMPT_FLOOR_MS`): what this person may see changed, or the head
   * cannot say whether it did. The first is a listing alone, which takes the lost notes off the device and never
   * waits behind a download; the second is the whole pass it was before heads could say.
   */
  const promptRef = useRef<ReturnType<typeof feedPasses> | null>(null);
  const relistRef = useRef<(workspaceId: string) => void>(() => {});
  /** Whether this context's head says when access moved. Those listings stay owed until one of them succeeds. */
  const told = useCallback((workspaceId: string) => accessOf(feedRef.current?.get(workspaceId)) !== null, []);
  if (promptRef.current === null) {
    promptRef.current = feedPasses({
      now: () => Date.now(),
      run: (workspaceIds) => {
        for (const workspaceId of workspaceIds.filter(told)) relistRef.current(workspaceId);
        const untold = workspaceIds.filter((workspaceId) => !told(workspaceId));
        if (untold.length > 0) syncRef.current(untold);
      },
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      floorMs: PROMPT_FLOOR_MS,
      // A pass of every context may fail as the listing before it did, so it does not stand in for one.
      owed: told,
      // The context on screen lost a note at once, by the tree signal, before that signal had a floor.
      atOnce: (workspaceId) => workspaceId === focused.current && told(workspaceId),
    });
  }
  /**
   * The context somebody last opened. Listed first, and downloaded first, on
   * every pass: the list's order is `syncAll`'s priority.
   */
  const focused = useRef<string | null>(null);

  /** The engine's dependencies for one session, shared by a pass and a refresh. */
  const engine = useCallback(
    (store: NonNullable<Awaited<ReturnType<typeof openSavedCopies>>>): MirrorSyncDeps => {
      const epoch = epochRef.current;
      const mine = () => epoch === currentEpoch();
      const kv = kvRef.current!;
      return {
        store,
        epoch,
        mine,
        now: () => Date.now(),
        needed: (workspaceId) => neededEtags(kv, workspaceId),
        keepsBody,
        onlineOnly: isOnlineOnly,
        // The workspace's object first, through the gateway, as a tab's walk
        // asks (`gatewayTree.ts`): one call judged there, instead of the control
        // plane reading the same object a thousand rows a call (@supa,
        // 2026-12-16: device walks were most of its tree reads). Then the
        // Convex tree's rows; the bucket is never walked, and a workspace the
        // tree does not serve is refused instead (decided by the owner,
        // 2026-10-13).
        manifest: (workspaceId, cursor, known) =>
          manifestGatewayFirst({
            workspaceId,
            cursor,
            ...(known === undefined ? {} : { known }),
            via: deviceWalkVia.current,
            gateway: actionsRef.current.gatewayTree,
            control: (asked) =>
              withTimeout(
                actionsRef.current.syncManifest({ workspaceId, source: "tree", ...(asked === undefined ? {} : { cursor: asked }) }),
                MANIFEST_TIMEOUT_MS,
              ),
          }),
        // Only what changed since the last walk, while that walk is fresh
        // (`mirrorListing.ts`): a sync that costs one page, not the tree. Asked
        // only of the road that gave the cursor (`changesByRoad`).
        changes: (workspaceId, cursor) => {
          const { gatewayChanges, syncTreeChanges } = actionsRef.current;
          return changesByRoad({
            workspaceId,
            cursor,
            gateway: gatewayChanges,
            control: syncTreeChanges && ((args) => withTimeout(syncTreeChanges(args), MANIFEST_TIMEOUT_MS)),
          });
        },
        onUnanswered: (workspaceId) => {
          if (mine() && mounted.current) passesRef.current?.unanswered(workspaceId);
        },
        readNotes: (workspaceId, paths) =>
          readForMirror(
            async (asked, plain) =>
              (
                await withTimeout(
                  actionsRef.current.readNotes({ workspaceId, paths: asked, ...(plain ? { plain: true } : {}) }),
                  READ_TIMEOUT_MS,
                )
              ).results,
            paths,
          ),
        onListed: (workspaceId) => {
          if (mine()) publishMirrorListed(workspaceId);
        },
        onFetched: (workspaceId) => {
          if (mine()) publishMirrorNotesChanged(workspaceId);
        },
        onChecked: (workspaceId) => {
          if (!mine()) return;
          // Said without reading the index back: the point of a quiet
          // catch-up is that it parses and writes nothing.
          const before = mirrorStatuses().get(workspaceId);
          if (before?.state === "synced" || before?.state === "partial") {
            publishMirrorStatus(workspaceId, { ...before, lastSyncedAt: Date.now() });
          }
        },
        onProgress: (workspaceId, progress) => {
          if (!mine()) return;
          const before = mirrorStatuses().get(workspaceId);
          publishMirrorStatus(workspaceId, {
            bytes: before?.bytes ?? 0,
            lastSyncedAt: before?.lastSyncedAt ?? null,
            state: "syncing",
            notes: progress.done,
            remaining: progress.total - progress.done,
            total: progress.total,
          });
        },
      };
    },
    [],
  );

  /** Say what is already on the device, before and without any sync. */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const store = await openSavedCopies();
      for (const target of targets) {
        if (cancelled || epochRef.current !== currentEpoch()) return;
        if (store === null) {
          // A browser tab keeps no copy by design, and says nothing about one.
          if (mirrorSupported()) publishMirrorStatus(target.workspaceId, UNAVAILABLE);
          continue;
        }
        if (target.tier === "unknown") continue;
        publishMirrorStatus(
          target.workspaceId,
          statusFromIndex(await readIndex(store, target.tier, target.workspaceId)),
        );
      }
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [targets]);

  /** One pass over every context, or over `only`: the contexts whose head moved (`feedPasses.ts`). */
  const sync = useCallback((only?: readonly string[]) => {
    if (reachabilityRef.current !== "online") return;
    if (epochRef.current !== currentEpoch()) return;
    const wanted = only === undefined ? null : new Set(only);
    const asked = targetsRef.current.filter((target) => wanted === null || wanted.has(target.workspaceId));
    if (asked.length === 0) return;
    if (running.current) {
      if (wanted === null || again.current === "all") again.current = "all";
      else again.current = new Set([...(again.current ?? []), ...wanted]);
      return;
    }
    running.current = true;
    // A pass of every context covers each head that moved before it: their floors start again here.
    if (wanted === null) {
      const all = asked.map((target) => target.workspaceId);
      passesRef.current?.passed(all);
      promptRef.current?.passed(all);
    }

    void (async () => {
      const store = await openSavedCopies();
      if (store === null) return;
      // Which workspaces are online only, before the first body is asked for.
      await loadDownloadChoices(kvRef.current!);
      const deps = engine(store);
      const { mine } = deps;
      const first = focused.current;
      const ordered = [...asked].sort(
        (a, b) => Number(b.workspaceId === first) - Number(a.workspaceId === first),
      );
      const runs = await syncAll(
        deps,
        ordered,
        // Each context's line settles as soon as its own run does, rather than
        // reading "Downloading…" until every other context has finished too.
        async (run) => {
          if (!mine()) return;
          publishMirrorStatus(
            run.workspaceId,
            statusFromIndex(await readIndex(store, run.scope, run.workspaceId)),
          );
        },
      );
      if (mine()) onSyncedRef.current?.(runs);
    })()
      .catch(() => {
        // `syncAll` does not throw; a store that does is a sync that did
        // nothing, and the next trigger tries again.
      })
      .finally(() => {
        running.current = false;
        const next = again.current;
        again.current = null;
        if (next === "all") sync();
        else if (next !== null) sync([...next]);
      });
  }, [engine]);

  /*
    A project List or Board opened on a folder: that folder's notes now, not
    whenever the pass reaches them (`mirrorFolder.ts`). Outside the pass's
    single flight for the same reason a refresh is. Remembered until it can
    run and run again on every trigger below (`folderFreshener.ts`).
  */
  const freshener = useMemo(
    () =>
      folderFreshener({
        ready: (workspaceId) =>
          reachabilityRef.current === "online" &&
          epochRef.current === currentEpoch() &&
          targetsRef.current.some((each) => each.workspaceId === workspaceId),
        run: async (workspaceId, folder) => {
          const target = targetsRef.current.find((each) => each.workspaceId === workspaceId);
          const store = await openSavedCopies();
          if (target === undefined || store === null) return;
          await loadDownloadChoices(kvRef.current!);
          await freshenFolder(engine(store), target, folder);
        },
      }),
    [engine],
  );
  /*
    A context somebody opened, re-listed now: one metadata walk, outside the
    pass's single flight, so it never waits behind another context's
    downloads. Concurrent with a pass is safe — the index is written under a
    lock, and an older walk never undoes a newer one (`commitListing`) — and
    one refresh per context at a time is all it runs; a request that lands
    during one runs once more after it.
  */
  const refreshing = useRef(new Map<string, boolean>());
  const walkedAt = useRef(new Map<string, number>());
  const walkedFrom = useRef(new Map<string, string | undefined>());
  // Contexts somebody asked to see now, and how to wake a tab walk held for the tree signal's floor.
  const wantedNow = useRef(new Set<string>());
  const wakeHeld = useRef(new Map<string, () => void>());
  const runRefresh = useCallback((workspaceId: string, walk: () => Promise<void>) => {
    const inFlight = refreshing.current;
    if (inFlight.has(workspaceId)) {
      inFlight.set(workspaceId, true);
      return;
    }
    inFlight.set(workspaceId, false);
    void (async () => {
      do {
        inFlight.set(workspaceId, false);
        await walk();
      } while (inFlight.get(workspaceId) === true && epochRef.current === currentEpoch());
    })()
      .catch(() => {})
      .finally(() => inFlight.delete(workspaceId));
  }, []);
  /** One device listing now. One that failed, or came while offline, is asked again a minute later: a note this person lost may still be here. */
  const relist = useCallback(
    (workspaceId: string) =>
      runRefresh(workspaceId, async () => {
        const target = targetsRef.current.find((each) => each.workspaceId === workspaceId);
        const store = await openSavedCopies();
        if (target === undefined || store === null || epochRef.current !== currentEpoch()) return;
        // Which workspaces are online only decides where a listing may resume from (`listForSync`).
        await loadDownloadChoices(kvRef.current!);
        const online = reachabilityRef.current === "online";
        const listed = online ? await refreshMetadata(engine(store), target).catch(() => "failed") : "failed";
        if (listed === "failed" && mounted.current) promptRef.current?.moved(workspaceId);
      }),
    [engine, runRefresh],
  );
  relistRef.current = relist;
  /** A walk with nowhere to write: a browser tab's tree (`serverTree.ts`). */
  const serverDeps = useCallback(
    (): Pick<MirrorSyncDeps, "manifest" | "mine" | "now" | "epoch"> => {
      const epoch = epochRef.current;
      const via = new Map<string, "gateway" | "convex">();
      return {
        epoch,
        mine: () => epoch === currentEpoch(),
        now: () => Date.now(),
        // The workspace's object first, through the gateway (`gatewayTree.ts`):
        // one call judged there, not the control plane reading it a thousand
        // rows at a time (@supa, 2026-12-16). Then the Convex tree's rows
        // (`lib/nodes/treeReads.ts`), never the bucket; the answer says where
        // it came from, and that sets how soon to walk again.
        manifest: async (workspaceId, cursor) => {
          const page = await manifestGatewayFirst({
            workspaceId,
            cursor,
            via,
            gateway: actionsRef.current.gatewayTree,
            control: async (asked) => {
              const controlPage = await withTimeout(
                actionsRef.current.syncManifest({
                  workspaceId,
                  source: "tree",
                  ...(asked === undefined ? {} : { cursor: asked }),
                }),
                MANIFEST_TIMEOUT_MS,
              );
              walkedFrom.current.set(workspaceId, controlPage.source);
              return controlPage;
            },
          });
          if (via.get(workspaceId) === "gateway") walkedFrom.current.set(workspaceId, "nodes");
          return page;
        },
      };
    },
    [],
  );
  useEffect(
    () =>
      onMirrorRefreshRequest((workspaceId, request) => {
        if (request.own === true && !deviceFirst()) return;
        focused.current = workspaceId;
        // A request somebody is waiting on wakes a tab walk held back for the tree signal's floor.
        if (request.background !== true) {
          wantedNow.current.add(workspaceId);
          wakeHeld.current.get(workspaceId)?.();
        }
        if (reachabilityRef.current !== "online") return;
        if (epochRef.current !== currentEpoch()) return;
        const target = targetsRef.current.find((each) => each.workspaceId === workspaceId);
        if (target === undefined) return;
        /*
          A browser tab keeps no copy, so its walk is held in memory instead
          (`serverTree.ts`): the side panel opens every folder from it, and
          this request — the tree signal's, or opening the context — is how
          it stays live.
        */
        if (!deviceFirst()) {
          if (target.tier === "unknown") return;
          const scope = target.tier;
          const refreshTab = async (signalFloor: number): Promise<"walked" | "told" | "unanswered"> => {
            // A busy workspace signals every few seconds; one walk of its
            // bucket per `SERVER_TREE_FLOOR_MS` is live enough and spares it.
            // Only the tree signal asking: the folders on screen are live, so wait the longer floor, unless somebody
            // asks meanwhile (`wakeHeld`), and then the usual one.
            for (;;) {
              const from = walkedFrom.current.get(workspaceId);
              const now = wantedNow.current.has(workspaceId);
              const floor = !now ? signalFloor : from === "nodes" ? NODES_TREE_FLOOR_MS : SERVER_TREE_FLOOR_MS;
              const wait = (walkedAt.current.get(workspaceId) ?? -Infinity) + floor - Date.now();
              if (wait <= 0) break;
              const woken = await new Promise<boolean>((resolve) => {
                const timer = setTimeout(() => resolve(false), wait);
                wakeHeld.current.set(workspaceId, () => {
                  clearTimeout(timer);
                  resolve(true);
                });
              });
              wakeHeld.current.delete(workspaceId);
              if (!woken) break;
            }
            // Gone while it waited: signed out, the console closed, or the context left. Offline: reconnecting asks again.
            const still = targetsRef.current.some((each) => each.workspaceId === workspaceId);
            if (!mounted.current || !still || epochRef.current !== currentEpoch() || reachabilityRef.current !== "online") return "told";
            wantedNow.current.delete(workspaceId);
            walkedAt.current.set(workspaceId, Date.now());
            const deps = serverDeps();
            const { epoch, mine, now: clock } = deps;
            const onTree = (tree: LiveTree) => {
              if (!mine() || !holdServerTree(scope, workspaceId, tree, epoch)) return;
              keepServerTree(scope, workspaceId, tree);
              publishMirrorListed(workspaceId);
            };
            // Only what changed, when this session has walked the whole list and still holds the object's marker for it.
            const { gatewayChanges } = actionsRef.current;
            if (gatewayChanges !== undefined) {
              const changes = (marker: string) => gatewayChanges({ workspaceId, marker });
              const answer = await askTreeChanges({ scope, workspaceId, epoch, changes, mine, now: clock, onTree });
              if (answer !== "walk") return answer;
            }
            await walkServerTree({
              manifest: (cursor) => deps.manifest(workspaceId, cursor),
              mine,
              now: clock,
              onTree,
              onBase: (base) => holdTreeBase(scope, workspaceId, epoch, base.walkedAt, base),
            });
            return "walked";
          };
          runRefresh(workspaceId, async () => {
            let floor = TREE_SIGNAL_FLOOR_MS;
            // An ask the object did not answer is made again with the same marker a minute later, not at the next change.
            while ((await refreshTab(floor)) === "unanswered") floor = UNANSWERED_RETRY_MS;
          });
          return;
        }
        /*
          A project List or Board was opened in this context: its walk is the
          freshen's, which commits the same listing and then fetches the notes
          whose version moved. A metadata walk alone left the List on the old
          bodies — an agent's new status reached the tree and not the page
          until the five-minute pass ("not updating in real time").
        */
        if (freshener.wants(workspaceId)) {
          freshener.retry(workspaceId);
          return;
        }
        // Only the tree signal asking, which cannot say what changed. Where the head says when access did, a pass once
        // the floor allows; where it cannot, a listing now, since this may be a share taken back.
        if (request.background === true && told(workspaceId)) {
          passesRef.current?.moved(workspaceId);
          return;
        }
        relist(workspaceId);
      }),
    [freshener, relist, runRefresh, serverDeps, told],
  );

  useEffect(() => onMirrorFolderRequest((workspaceId, folder) => freshener.request(workspaceId, folder)), [freshener]);

  // Mount, reconnection, and a change in which contexts there are.
  useEffect(() => {
    if (reachability !== "online") return;
    freshener.retry();
    sync();
    // A tab asks for its tree as the context opens, which on a cold load is
    // before the connection is known or the context list has landed — and the
    // request is dropped. Ask again now that both are here.
    const wanted = focused.current ?? lastMirrorRefreshRequest();
    if (!deviceFirst() && wanted !== null) requestMirrorRefresh(wanted);
  }, [reachability, sync, targets, freshener]);

  /*
    The feed: a context's head moved, so something this person may see
    changed there (or the rules did). One pass of that context alone catches
    up (`listForSync`) and fetches what moved, at most once per
    `FEED_PASS_FLOOR_MS`: one bots write to moves its head every few seconds,
    and a pass that cannot catch up lists the whole tree (`feedPasses.ts`).
  */
  const feedKey = [...(options.feed ?? new Map<string, string>())]
    .map(([workspaceId, token]) => `${workspaceId}=${token}`)
    .sort()
    .join("\n");
  const fedRef = useRef<ReadonlySet<string>>(new Set());
  fedRef.current = new Set(options.feed?.keys() ?? []);
  syncRef.current = sync;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      passesRef.current?.stop();
      promptRef.current?.stop();
    };
  }, []);
  useEffect(() => {
    const heads = feedRef.current ?? new Map<string, string>();
    promptRef.current?.heads(promptFeed(heads));
    passesRef.current?.heads(patientFeed(heads));
  }, [feedKey]);

  // A workspace switched to or from online only: drop or fetch its bodies now.
  useEffect(() => onDownloadChoiceChange(() => sync()), [sync]);

  // Back to the foreground, and a modest interval while it stays there.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    // Only for a context the feed does not reach: where every one has a head,
    // a change arrives as it lands and the interval would only repeat it.
    const tick = () => {
      if (targetsRef.current.every((target) => fedRef.current.has(target.workspaceId))) return;
      sync();
    };
    const start = () => {
      if (timer === null) timer = setInterval(tick, MIRROR_INTERVAL_MS);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    if (AppState.currentState !== "background") start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        start();
        freshener.retry();
        sync();
      } else if (state === "background") {
        stop();
      }
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [sync, freshener]);
}
