import type { ReactAction, ReactMutation, RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { storageLayoutAnswerIsCurrent } from "@context/convex/functions/lib/storageLayout";
import { EMPTY_QUERY_SPEC } from "../querySpec";
import { hasNewActivity } from "../activity/activity";
import type { ActivitySeen } from "../activity/useActivitySeen";
import { toBindStorageArgs, type Provider } from "../storage/connect";
import { atName, contextToneFor, describeScopes, formatCount, grantTone, lastUsedLabel } from "../format";
import { formatNotesTotal, notesTotalLabel, type totalNotes } from "../noteTotals";
import { isOwnClient } from "../../onboarding/tools";
import {
  buildConstellation,
  contextKindFor,
  type ClientInput,
  type ContextInput,
} from "../map/graph";
import type {
  ConsoleClient,
  ConsoleContext,
  ConsoleStat,
  ConsoleStorage,
  StorageActions,
} from "../types";
import type { GoogleConnection } from "../google/GoogleConnectionsCard";
import {
  memberOf,
  usable,
  type GoogleConnectionSummary,
  type GrantSummary,
  type StorageBinding,
  type WorkspaceSummary,
} from "./summaries";

/*
  What the live console derives from its subscriptions, as plain functions.
  Each is an expression that used to be written inline in
  `useLiveConsoleData`, moved verbatim; the hook still decides when each runs
  and what it is memoized on.
*/

/** What `useQueries` hands back: an answer, `undefined` in flight, or an `Error`. */
type QueryResults = Record<string, unknown>;

/** One subscription per workspace, keyed by id. Called inside the hook's memo. */
export function perWorkspaceQueries(
  workspaces: readonly WorkspaceSummary[] | undefined,
  includeConnections = true,
  personalLists?: ReadonlySet<string>,
): RequestForQueries {
  // An account with no contexts subscribes to nothing, and says so with the
  // shared constant rather than a fresh `{}`.
  const joined = memberOf(workspaces);
  if (joined.length === 0) return EMPTY_QUERY_SPEC;
  const spec: RequestForQueries = {};
  for (const workspace of joined) {
    if (includeConnections && !personalLists?.has(workspace.workspaceId)) spec[`grants:${workspace.workspaceId}`] = {
      query: api.functions.grants.listGrants,
      // Live connections only: every row the console draws is an active one.
      args: { workspaceId: workspace.workspaceId, activeOnly: true },
    };
    spec[`storage:${workspace.workspaceId}`] = {
      query: api.functions.storage.getStorageBinding,
      args: { workspaceId: workspace.workspaceId },
    };
    // listGoogleConnectionsHandler always returns [] outside an owned
    // personal workspace. Keep the other per-workspace subscriptions.
    if (workspace.kind !== "personal" || workspace.role !== "owner") continue;
    spec[`google:${workspace.workspaceId}`] = {
      query: api.functions.googleConnect.listGoogleConnections,
      args: { workspaceId: workspace.workspaceId },
    };
  }
  return spec;
}

/** The rail's rows, one per workspace this person can reach. */
export function consoleContextsFrom(
  workspaces: readonly WorkspaceSummary[] | undefined,
  results: QueryResults,
  /** When each last had news and was last caught up with (`../activity/useActivitySeen.ts`); none offline. */
  marks?: Pick<ActivitySeen, "newsAt" | "seenAt">,
): ConsoleContext[] {
  return (workspaces ?? []).map((workspace) => ({
    id: workspace.workspaceId,
    slug: workspace.slug,
    ...(workspace.aliases === undefined ? {} : { aliases: workspace.aliases }),
    displayName: workspace.displayName,
    role: workspace.role,
    kind: workspace.kind,
    ...(workspace.hosting === "local" ? { hosting: workspace.hosting } : {}),
    structureTemplate: workspace.structureTemplate,
    /*
      `contextToneFor`, not `contextTone`: the pinned context has no storage
      subscription behind it (see `memberOf`), and `contextTone` reads that
      silence as a missing binding and answers `warn` — a permanent amber alarm
      about somebody else's bucket, on every account's rail. The distinction is
      argued in full where the function lives.
    */
    status: workspace.hosting === "local" ? "neutral" : contextToneFor({
      storageStatus: usable<StorageBinding | null>(
        results[`storage:${workspace.workspaceId}`],
      )?.status,
      pinned: workspace.pinned,
    }),
    meetingsFolder: workspace.meetingsFolder,
    // One rule, one place. See `hasNewActivity`.
    hasNewActivity: marks?.seenAt(workspace.workspaceId) !== undefined &&
      hasNewActivity(marks.newsAt(workspace.workspaceId), marks.seenAt(workspace.workspaceId)),
    // The leaf, not the picture: the bytes are fetched once per leaf per
    // session, just below. Putting them on this row would make every poll of
    // the console carry a megabyte per workspace.
    icon: workspace.icon,
    pinned: workspace.pinned,
    offersAllContextUsers: workspace.offersAllContextUsers,
  }));
}

/** The map, laid out from ids and labels only. Called inside the hook's memo. */
export function constellationFrom(graphKey: string) {
  const parsed = JSON.parse(graphKey) as [
    Array<[string, string, string, string]>,
    Array<[string, string, string]>,
  ];
  const contextInputs: ContextInput[] = parsed[0].map(([id, slug, role, kind]) => ({
    id,
    label: atName(slug),
    sub: kind === "shared" ? `shared · ${role}` : role,
    kind: contextKindFor(role, kind),
  }));
  const clientInputs: ClientInput[] = parsed[1].map(([id, contextId, label]) => ({
    id,
    label,
    contextId,
  }));
  return buildConstellation({ contexts: contextInputs, clients: clientInputs });
}

/** The Connections rows: every active grant, app wide. */
export function consoleClientsFrom(
  activeGrants: GrantSummary[],
  contexts: ConsoleContext[],
  revoke: (args: { grantId: Id<"oauthGrants"> }) => Promise<unknown>,
): ConsoleClient[] {
  const now = Date.now();

  // Every grant, not the selected context's: Connections is app level, and one
  // endpoint serves all of them. The row carries which context let the client
  // in, because that is what the grant is attached to and what Revoke acts on.
  const slugOf = new Map(contexts.map((context) => [context.id, atName(context.slug)]));

  const clients: ConsoleClient[] = activeGrants.map((grant) => ({
    id: grant.grantId,
    name: grant.clientName ?? grant.clientId,
    context: slugOf.get(grant.workspaceId) ?? "a context",
    detail: `${describeScopes(grant.scopes)} · ${lastUsedLabel(grant.lastUsedAt, now)}`,
    // Straight from the server's own answer, never derived here: `isMine` is
    // what `listGrants` compared the row against the caller, and the console
    // has no business re-deciding it from a user id it would have to be told.
    mine: grant.isMine,
    machine: grant.isMachine === true,
    app: isOwnClient(grant.clientId),
    status: grantTone(grant.status, grant.lastUsedAt),
    // The answer goes to the row, which says so when it failed.
    revoke: () => revoke({ grantId: grant.grantId }),
    ...(grant.removal === undefined ? {} : { removal: grant.removal }),
  }));
  return clients;
}

/*
  Three values, not two. `binding` is `undefined` until the subscription
  answers and `null` when the answer is "no bucket", and the difference is
  the difference between a pause and an accusation — see `ConsoleData.storage`.
*/
export function consoleStorageFrom(
  binding: StorageBinding | null | undefined,
): ConsoleStorage | null | undefined {
  const storage: ConsoleStorage | null | undefined =
    binding === undefined
      ? undefined
      : binding === null
        ? null
        : {
          connected: binding.status === "connected",
          status: binding.status,
          provider: binding.provider,
          bucket: binding.bucket,
          endpoint: binding.endpoint,
          region: binding.region,
          rootPrefix: binding.rootPrefix,
          accessKey: binding.maskedAccessKeyId,
          conditionalWrite: binding.capabilities.conditionalWrite,
          noteCount: binding.noteCount,
          noteCountedAt: binding.noteCountedAt,
          noteCountTruncated: binding.noteCountTruncated,
          scaffoldReason: binding.scaffoldReason,
          scaffoldQueuedAt: binding.scaffoldQueuedAt,
          layoutState: binding.storageLayoutState,
          layoutStateAt: binding.storageLayoutAt,
          /*
            Asked *and* answered by the question we still stand behind. The
            probe before this one looked only for a migration state file, so a
            bucket we scaffolded ourselves answered "nobody has run it" and
            every new workspace was offered the update on its first load. Those
            rows are still out there; the predicate is what gets them re-asked
            rather than believed.
          */
          layoutChecked: storageLayoutAnswerIsCurrent(binding),
          forcePathStyle: binding.forcePathStyle,
          // `objectCount`, `paraPresent` and `versioningOn` are deliberately
          // not set. Nothing has counted this bucket, looked for PARA folders,
          // or read its versioning setting, so the pane draws no row for any of
          // them rather than a plausible one. See `ConsoleStorage`.
          lastError: binding.lastError,
          errorCode: binding.errorCode,
          updatedAt: binding.updatedAt,
          lastVerifiedAt: binding.lastVerifiedAt,
          managed: binding.managed,
          handoffStatus: binding.handoffStatus,
          handoffPhase: binding.handoffPhase,
          handoffObjectsTotal: binding.handoffObjectsTotal,
          handoffObjectsProcessed: binding.handoffObjectsProcessed,
          handoffErrorCode: binding.handoffErrorCode,
          encryption: binding.encryption ?? undefined,
          handoffBucket: binding.handoffBucket,
          handoffClaimed: binding.handoffClaimed,
          handoffFailedKeys: binding.handoffFailedKeys,
          leftBehind: binding.leftBehind,
          handoffReadyToSwitch: binding.handoffReadyToSwitch,
          handoffExistingFiles: binding.handoffExistingFiles,
          managedRetainedUntil: binding.managedRetainedUntil,
        };
  return storage;
}

/** The selected context's Google accounts, or none. */
export function googleConnectionsFrom(
  selectedContextId: Id<"workspaces"> | null,
  results: QueryResults,
): GoogleConnection[] {
  const googleConnections: GoogleConnection[] =
    selectedContextId === null
      ? []
      : (
          usable<GoogleConnectionSummary[]>(
            results[`google:${selectedContextId}`],
          ) ?? []
        ).map((connection) => ({
          connectionId: connection.connectionId,
          email: connection.email,
          syncServices: connection.syncServices,
          readOnly: connection.readOnly ?? [],
          syncStatus: connection.syncStatus,
          sync: connection.sync,
          lastSyncStartedAt: connection.lastSyncStartedAt,
          lastSyncCompletedAt: connection.lastSyncCompletedAt,
          errorCode: connection.errorCode,
          lastError: connection.lastError,
          narrowed: connection.narrowed,
          leftOut: connection.leftOut,
          gmail: connection.gmail,
          calendar: connection.calendar,
          chat: connection.chat,
          syncRun: connection.syncRun,
        }));
  return googleConnections;
}

/** The owner-only storage controls, as the hook holds them for this render. */
export interface StorageMutations {
  reverifyStorage: ReactMutation<typeof api.functions.storage.reverifyStorage>;
  bindStorage: ReactAction<typeof api.functions.storage.bindStorage>;
  startManagedStorageHandoff: ReactAction<
    typeof api.functions.storage.startManagedStorageHandoff
  >;
  startStorageMove: ReactAction<typeof api.functions.storage.startStorageMove>;
  cancelManagedStorageHandoff: ReactMutation<
    typeof api.functions.managedHandoff.cancelManagedStorageHandoff
  >;
  chooseExistingFilesForHandoff: ReactMutation<
    typeof api.functions.managedHandoff.chooseExistingFilesForHandoff
  >;
  dismissLeftBehind: ReactMutation<typeof api.functions.managedHandoff.dismissLeftBehind>;
  disconnectStorage: ReactMutation<typeof api.functions.storage.disconnectStorage>;
  observeStorageLayout: ReactMutation<typeof api.functions.storage.observeStorageLayout>;
}

// `bindStorage`, `reverifyStorage` and `disconnectStorage` are all owner-only
// on the backend, so the whole object is absent for anyone else rather than
// present-and-disabled. A control that is never offered cannot mislead; a
// disabled one that an editor could reasonably expect to work does.
export function storageActionsFor(
  selectedContextId: Id<"workspaces"> | null,
  isOwner: boolean,
  {
    reverifyStorage,
    bindStorage,
    startManagedStorageHandoff,
    startStorageMove,
    cancelManagedStorageHandoff,
    chooseExistingFilesForHandoff,
    dismissLeftBehind,
    disconnectStorage,
    observeStorageLayout,
  }: StorageMutations,
): StorageActions | undefined {
  const storageActions: StorageActions | undefined =
    selectedContextId === null || !isOwner
      ? undefined
      : {
          workspaceId: selectedContextId,
          reverify: () => reverifyStorage({ workspaceId: selectedContextId }),
          connect: async (values) => {
            const args = toBindStorageArgs(values, selectedContextId);
            return await bindStorage({
              ...args,
              workspaceId: selectedContextId,
              provider: args.provider as Provider,
            });
          },
          handoff: async (values) => {
            const args = toBindStorageArgs(values, selectedContextId);
            return await startManagedStorageHandoff({
              ...args,
              workspaceId: selectedContextId,
              provider: args.provider as Provider,
            });
          },
          move: async (values) => {
            const args = toBindStorageArgs(values, selectedContextId);
            return await startStorageMove({
              ...args,
              workspaceId: selectedContextId,
              provider: args.provider as Provider,
            });
          },
          cancelHandoff: () => cancelManagedStorageHandoff({ workspaceId: selectedContextId }),
          chooseExistingFiles: (answer) =>
            chooseExistingFilesForHandoff({ workspaceId: selectedContextId, ...answer }),
          dismissLeftBehind: () => dismissLeftBehind({ workspaceId: selectedContextId }),
          disconnect: () => disconnectStorage({ workspaceId: selectedContextId }),
          /*
            Not a control anybody presses. It is the console asking the bucket
            where the storage-layout migration got to, so an already-migrated
            context stops being offered it — see
            `storage/StorageMigration.tsx`. Owner-only with the rest of this
            object because the backend is: it spends the workspace's request
            budget against the workspace's bucket.
          */
          observeLayout: () => observeStorageLayout({ workspaceId: selectedContextId }),
        };
  return storageActions;
}

// Three tiles, not the mockup's four. "in your own bucket" is still gone:
// nothing measures a bucket's size, so there is no honest value to put in
// it, and #20's fix — delete the tile rather than print a constant or a
// permanent em dash — still stands for everything unmeasured.
//
// "notes across all" is back because it is measured now. It is app level
// like the other two, summing every context this person can reach, which
// costs nothing: the hook already subscribes to every workspace's binding
// for the rail's status pips. The tile is absent, not zero, until something
// has walked at least one bucket, and carries a `+` when the total is a
// floor — see `noteTotals.ts`.
//
// And the same rule for the other two, which is the one this file already
// states and this list did not follow: `contexts` and `activeGrants` are
// empty while the first round trip is outstanding, so a cold launch drew
// "0 in your context" and "0 AI clients connected" — counts of lists that
// had not been fetched, on the console of somebody who has both. Filmed on
// a native cold launch, beside a Map captioned "0 connected".
export function consoleStats(
  workspaces: readonly WorkspaceSummary[] | undefined,
  notes: ReturnType<typeof totalNotes>,
  contexts: ConsoleContext[],
  activeGrants: GrantSummary[],
): ConsoleStat[] {
  return workspaces === undefined
    ? []
    : [
        ...(notes === null
          ? []
          : [
              {
                value: formatNotesTotal(notes),
                /*
                  Dated by its stalest walk, because the number is a
                  measurement rather than a live reading: `noteCount` is
                  written only by verification, so a context filled in
                  afterwards through the gateway contributes what it held
                  then, for ever. The caption is where that goes — see
                  `noteTotals.ts` — and an undated total keeps the wording it
                  has always had.
                */
                label: notesTotalLabel(notes, Date.now()),
              },
            ]),
        { value: formatCount(contexts.length), label: "in your context" },
        // Apps, as `groupClients` draws them: one per name, not one per grant.
        {
          value: formatCount(
            new Set(activeGrants.filter((grant) => !isOwnClient(grant.clientId)).map((grant) => grant.clientName ?? grant.clientId)).size,
          ),
          label: "AI clients connected",
        },
      ];
}
