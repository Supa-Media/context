import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { knownOffline } from "../../offline/reachability";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { gatewayOriginFrom } from "../../meetings/gateway";
import { onReturnToApp } from "../../app/returnToApp";
import type { CacheScope } from "../../offline/keys";
import {
  DurableCollaborationController,
  type DurableCollaboration,
  type DurableStatus,
  type LiveUpdate,
  type Unsynced,
} from "./durable";
import { collaborationTransport } from "./transport";
import { KEEP_EARLY_TYPING_FLAG } from "./earlyTyping";
import { useFlagOnceKnown } from "../../flags/useFlag";

export interface UseCollaborationOptions {
  workspaceId: string | null;
  endpoint: string | null;
  path: string | null;
  scope: CacheScope;
  initialText: () => string;
  /** The version `initialText` is; see `initialEtag` in `durable.ts`. */
  initialEtag?: () => string | null;
  legacyDraft?: () => { baseline: string; desired: string; baseEtag?: string | null } | undefined;
  editable: boolean;
  enabled?: boolean;
  onText: (text: string) => void;
  onState?: (state: { text: string; etag: string | null; status: DurableStatus; pending: number; unsynced?: Unsynced; refusal?: string; recovery?: { baseline: string; desired: string; baseEtag?: string | null }; legacyAdopted?: { path: string; text: string; baseEtag: string } }) => void;
  /** `take` gives the controller typing that still goes to the old save path, until the page is drawn with this one. */
  onOwned?: (path: string, owned: boolean, take?: (text: string) => void) => void;
  /**
   * The last rename this console started, set on the press and set again the
   * other way round when it is refused. The note keeps its controller across
   * it — see `retarget` — rather than starting cold at the new name.
   */
  rename?: { id: number; from: string; to: string } | null;
}

const emptyState: DurableCollaboration = {
  mode: "durable",
  ready: false,
  status: "loading",
  pending: 0,
  etag: null,
  documentId: null,
  text: "",
  revision: "",
  drafting: false,
  onChange: () => {},
  onVersionedChange: () => {},
  onUpdate: () => false,
  recovery: undefined,
  legacyAdopted: undefined,
  unsynced: undefined,
  repair: () => {},
  shared: null,
};

function statusMessage(status: DurableStatus): string | undefined {
  switch (status) {
    case "offline":
      return "Saved on this device; waiting for a connection.";
    case "storing":
      return "Saving on this device…";
    case "syncing":
      return "Syncing to your bucket…";
    case "error":
      return "Saved in memory; local storage or sync failed, so keep this note open until it recovers.";
    case "unavailable":
      return "Note unavailable; your changes are kept on this device.";
    case "revoked":
      return "Your collaboration access was revoked; local edits are kept on this device.";
    default:
      return undefined;
  }
}

/** Steve Jobs's words (SUPA-368). Only while they are true: the words are on this device and will be sent. */
export const SYNC_REFUSED =
  "Sync isn't available right now. Your words are saved on this device and will sync when it's back.";

/** What the note's foot says about its sync, or nothing where the save state says it all. */
function syncMessage(state: Pick<DurableCollaboration, "status" | "recovery" | "unsynced" | "refusal">): string | undefined {
  if (state.refusal !== undefined) return state.refusal;
  if (state.unsynced === "unstored") return statusMessage("error");
  if (state.unsynced === "revoked") return statusMessage("revoked");
  if (state.unsynced === "discarded") return "You can no longer change this note. Your early typing was not kept.";
  if (state.unsynced === "refused" && state.status !== "storing") return SYNC_REFUSED;
  if (state.unsynced === "error") return "Saved on this device; sync failed, so keep this note open until it recovers.";
  // An offline draft typed here is not one to review: it says where it is, like any edit.
  return state.recovery === undefined || state.recovery.offline === true
    ? statusMessage(state.status)
    : "An older offline draft needs review before it can sync.";
}

/** Bind one note to the durable gateway protocol; presence remains a UI overlay. */
export function useCollaboration(options: UseCollaborationOptions): DurableCollaboration | undefined {
  const mint = useConsoleGrant();
  const keepEarlyTyping = useFlagOnceKnown(KEEP_EARLY_TYPING_FLAG) === true;
  // Read only when a controller is built: a flag answer or flip later is applied to the live controller in place, so
  // the note is never torn down and rebuilt under somebody's typing.
  const keepEarlyTypingRef = useRef(keepEarlyTyping);
  keepEarlyTypingRef.current = keepEarlyTyping;
  const controller = useRef<DurableCollaborationController | null>(null);
  const callbacks = useRef(options);
  callbacks.current = options;
  const [state, setState] = useState<DurableCollaboration>(emptyState);
  const [generation, setGeneration] = useState(0);
  // Bumped when the controller finds the note at this path is a different
  // document from the one it held, so a fresh one starts. See `adoptGeneration`.
  const [restarts, setRestarts] = useState(0);

  /*
    Which document the controller is for, as opposed to which path. A rename
    this console made moves the path and keeps the document: the controller is
    told the new name (`retarget`) instead of being stopped and rebuilt, which
    threw away the typing it had not sent and put the bucket's older text over
    the editor. Anything else that changes the path is a different note.
  */
  const identity = useRef<{ path: string | null; generation: number }>({ path: options.path, generation: 0 });
  if (identity.current.path !== options.path) {
    const rename = options.rename;
    const followed =
      rename !== undefined && rename !== null &&
      rename.from === identity.current.path && rename.to === options.path &&
      controller.current !== null && controller.current.path === rename.from;
    if (followed && options.path !== null) controller.current!.follow(options.path);
    identity.current = {
      path: options.path,
      generation: identity.current.generation + (followed ? 0 : 1),
    };
  }
  const documentGeneration = identity.current.generation;
  /*
    The document generation the live controller was made for, so the handle
    returned below always matches the note in `options.path`. A new path
    bumps the generation in render; the controller before it is stopped by
    the effect that follows. A rename keeps the generation, and its
    controller.
  */
  const builtFor = useRef<number | null>(null);

  const take = (live: DurableCollaborationController) => (text: string) => {
    if (callbacks.current.editable) live.changeForHook(text);
  };

  const active =
    options.enabled !== false &&
    options.workspaceId !== null &&
    options.endpoint !== null &&
    options.path !== null &&
    options.path.endsWith(".md") &&
    !options.path.endsWith(".excalidraw.md");
  /*
    The note on screen, before it was shared. The read after a rename, or
    after a new note's first save, is the first to come back with a `c2.`
    version, and the controller then starts under somebody mid-sentence: it
    takes their typing as a draft at once (`draftWaitMs: 0`) rather than
    holding the note read-only for its first read. Followed across this
    console's rename, since the read that shares it can land in the same
    render as the new name.
  */
  const unshared = useRef<string | null>(null);
  if (!active) unshared.current = options.path;
  else if (options.rename?.to === options.path && unshared.current === options.rename.from) unshared.current = options.path;

  useEffect(() => {
    const path = identity.current.path;
    const workspaceId = options.workspaceId;
    const endpoint = options.endpoint;
    if (!active || path === null || workspaceId === null || endpoint === null || typeof fetch !== "function") {
      controller.current?.stop();
      controller.current = null;
      builtFor.current = null;
      if (path !== null) options.onOwned?.(path, false);
      setState(emptyState);
      return;
    }

    const origin = gatewayOriginFrom(endpoint);
    if (origin === null) return;
    let stopped = false;
    /*
      Whether this controller still matches the note in `options.path`.
      `callbacks` is updated in render and this controller is stopped in the
      cleanup below, so its callbacks check this rather than `stopped` alone.
      A rename keeps the generation.
    */
    const made = documentGeneration;
    const live = () => !stopped && identity.current.generation === made;
    const transport = collaborationTransport(origin, async (rejected) => {
      const grant = await mint({ workspaceId: workspaceId as never }, rejected === undefined ? false : { rejected });
      return grant.accessToken;
    });
    let next: DurableCollaborationController;
    const earlyTyping = keepEarlyTypingRef.current;
    next = new DurableCollaborationController({
      workspaceId,
      path,
      scope: options.scope,
      initialText: options.initialText(),
      // Read when typing starts: see `base` in `durable.ts`.
      // Only while current; with no version, nothing is taken as a draft.
      base: () => live()
        ? { text: callbacks.current.initialText(), etag: callbacks.current.initialEtag?.() ?? null }
        : { text: "", etag: null },
      legacyDraft: options.legacyDraft?.(),
      ...(unshared.current === path ? { draftWaitMs: 0 } : {}),
      ...(earlyTyping ? { dropEarlyDraftOnRevoked: true } : {}),
      transport,
      online: () => !knownOffline(),
      canWrite: () => callbacks.current.editable,
      onRestart: () => {
        if (!live()) return;
        // The replacement is not ready until it has read the note, and the
        // editor must not take typing on the strength of this one's state.
        setState(emptyState);
        setRestarts((value) => value + 1);
      },
      onText: (text) => {
        if (live()) callbacks.current.onText(text);
      },
      onState: (nextState) => {
        if (!live()) return;
        setState({
          mode: "durable",
          ready: nextState.ready,
          drafting: nextState.drafting,
          status: nextState.status,
          pending: nextState.pending,
          etag: nextState.etag,
          documentId: nextState.documentId,
          shared: next.state.shared,
          text: nextState.text,
          revision: next?.state.revision ?? "",
          ...(nextState.unsynced === undefined ? {} : { unsynced: nextState.unsynced }),
          ...(nextState.refusal === undefined ? {} : { refusal: nextState.refusal }),
          ...(nextState.recovery === undefined ? {} : { recovery: nextState.recovery }),
          ...(nextState.legacyAdopted === undefined ? {} : { legacyAdopted: nextState.legacyAdopted }),
          onUpdate: (documentId, update) => next.applyLocalUpdate(documentId, update),
          onChange: (text) => next.changeForHook(text),
          onVersionedChange: (text, base) => next.changeVersionedForHook(text, base),
          repair: () => next.repairForHook(),
          subscribeLiveUpdates: (listener) => next.subscribeLiveUpdates(listener),
          receiveLiveUpdate: (documentId, update) => next.receiveLiveUpdate(documentId, update),
        });
        callbacks.current.onState?.({
          text: nextState.text,
          etag: nextState.etag,
          status: nextState.status,
          pending: nextState.pending,
          ...(nextState.unsynced === undefined ? {} : { unsynced: nextState.unsynced }),
          ...(nextState.refusal === undefined ? {} : { refusal: nextState.refusal }),
          ...(nextState.recovery === undefined ? {} : { recovery: nextState.recovery }),
          ...(nextState.legacyAdopted === undefined ? {} : { legacyAdopted: nextState.legacyAdopted }),
        });
        setGeneration((value) => value + 1);
      },
    });
    controller.current = next;
    builtFor.current = documentGeneration;
    // Drawn now, from a clean state, not at its first report.
    setState(emptyState);
    setGeneration((value) => value + 1);
    unshared.current = null;
    options.onOwned?.(path, true, take(next));
    void next.start();
    // Online again, and also focus: a rollout can briefly return 404 while
    // the gateway route is being promoted. Retry when the app becomes usable
    // again even though the presence socket is intentionally closed in
    // `unavailable` state.
    const stopRepairing = onReturnToApp(() => next.repairForHook());
    return () => {
      stopped = true;
      stopRepairing();
      callbacks.current.onOwned?.(next.path, false);
      next.stop();
      if (controller.current === next) {
        controller.current = null;
        builtFor.current = null;
      }
    };
    // The note identity is the resource. Text and callbacks are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, options.endpoint, mint, documentGeneration, options.scope, options.workspaceId, restarts]);

  // A flag that answers or flips after this note opened changes only what the live controller takes; it is never
  // rebuilt for it (`keepEarlyTyping` is deliberately not a dependency of the controller effect above).
  useEffect(() => {
    if (keepEarlyTyping) controller.current?.enableEarlyTyping();
    else controller.current?.disableEarlyTyping();
  }, [keepEarlyTyping]);

  /*
    The rename itself: held while it is on its way, so nothing is sent to a
    note the gateway is moving; pointed at the new name when it lands (the
    path moves under the same document, above); let go when it is refused.
  */
  const rename = options.rename ?? null;
  useEffect(() => {
    const live = controller.current;
    if (live === null || rename === null) return;
    if (rename.from === live.path && options.path === rename.from) live.hold();
    else if (rename.to === live.path) live.release();
  }, [rename, options.path]);
  useEffect(() => {
    const live = controller.current;
    const path = options.path;
    if (live === null || path === null || live.path === path) return;
    const from = live.path;
    live.retarget(path);
    callbacks.current.onOwned?.(from, false);
    callbacks.current.onOwned?.(path, true, take(live));
  }, [options.path]);

  // Only the controller made for the note in `options.path`; see `builtFor`.
  const current = builtFor.current === documentGeneration ? controller.current : null;
  const subscribeLiveUpdates = useCallback((listener: (frame: LiveUpdate) => void) =>
    current?.subscribeLiveUpdates(listener) ?? (() => {}), [current]);
  const message = syncMessage(state);
  return useMemo(
    () => {
      if (!active || current === null) return undefined;
      return {
        ...state,
        // Read live: a controller takes typing from the moment it exists, before it first reports.
        ready: current.state.ready,
        drafting: current.state.drafting,
        text: current.state.text,
        revision: current.state.revision,
        shared: current.state.shared,
        onChange: (text: string) => {
          if (callbacks.current.editable) current.changeForHook(text);
        },
        onVersionedChange: (text: string, base: string) => {
          if (callbacks.current.editable) current.changeVersionedForHook(text, base);
        },
        onUpdate: (documentId: string, update: string) => {
          if (!callbacks.current.editable) return false;
          return current.applyLocalUpdate(documentId, update);
        },
        repair: () => current.repairForHook(),
        subscribeLiveUpdates,
        receiveLiveUpdate: (documentId, update) => current.receiveLiveUpdate(documentId, update),
        ...(message === undefined ? {} : { message }),
      };
    },
    // generation makes controller state changes visible; state itself carries the public values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, current, generation, message, state, subscribeLiveUpdates],
  );
}
