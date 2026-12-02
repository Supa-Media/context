import { useCallback, useMemo } from "react";
import { useAction, useConvex, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { describeQueryFailure } from "../failure";
import { EMPTY_QUERY_SPEC } from "../querySpec";
import {
  buildKeyExportDocument,
  canReadAuditTrail,
  deletionBlockedReason,
  type AdvancedView,
  type ConsoleAuditEvent,
  type KeyExportAction,
  type KeyExportDocument,
  type RawKeyExport,
  type WorkspaceDeletion,
} from "./advanced";

/**
 * The Advanced section, bound to the control plane.
 *
 * Both halves are owner-only in the console today, for two unrelated reasons
 * that happen to land on the same gate:
 *
 *  - `audit.listEvents` is readable by **any member** on the backend,
 *    deliberately, and `paths` is now gated server-side to the reader's own
 *    clearance or their own rows — see `canReadAuditTrail` for the current
 *    reasoning. The console's own subscription is stricter still: even with
 *    `paths` closed, a member reading the trail sees every row's incidence
 *    (action, actor, timestamp) and whatever `details` the allow-list
 *    publishes, and this hook is where the console keeps that narrower
 *    residual signal from becoming a first-class tab in every shared context
 *    until a product decision says otherwise.
 *  - `encryptionKeys.exportEncryptionKeys` is **owner-only**
 *    (`authorizeEncryptionExport`), so `keyExport` is absent — the whole
 *    property — for anyone else, the rule `StorageActions` states.
 *
 * Called from `useLiveConsoleData`, which owns every subscription the console
 * makes — do not call this from a pane.
 */

/**
 * How many rows to ask for: `listEvents`' own ceiling, named explicitly so a
 * server-side change is not a silent change to what this console shows.
 *
 * The ceiling rather than the default (50) because the panel folds
 * back-to-back repeats into one row (`auditGroups.ts`). The in-app agent
 * renews its sign-in on every load, so 50 events could be 50 renewals, which
 * fold to one row and leave the trail looking empty of real changes.
 */
const AUDIT_LIMIT = 200;

/**
 * Convex hands back `undefined` while loading and an `Error` when a query
 * threw. Only true of `useQueries` — see `useMembers`'s copy of this guard.
 */
function usable<T>(value: unknown): T | undefined {
  if (value === undefined || value instanceof Error) return undefined;
  return value as T;
}

export function useAdvanced(options: {
  workspaceId: Id<"workspaces"> | null;
  /** The caller's role in this context, or `undefined` while it is unknown. */
  role: string | undefined;
  /** `personal` or `shared`. Only a shared context is deletable from here. */
  kind: string | undefined;
  /** The addressable name, with or without its `@`. */
  slug: string | undefined;
  /**
   * Whether the Settings section that draws the audit trail (Activity) is the
   * open one. The trail is subscribed only while it is: a subscription
   * re-sends its whole 200-row answer each time a matching audit row
   * changes, and nothing else in the console reads it. Closed is "nothing
   * asked" — no rows, not loading — and never a different access answer.
   */
  auditOpen?: boolean;
}): AdvancedView {
  const { workspaceId, role, kind, slug, auditOpen = false } = options;
  // Owner-only in the console — see `canReadAuditTrail` for why this is
  // stricter than what `listEvents` itself allows on the backend, and never
  // relax it without the server-side fix that section describes.
  const isOwner = canReadAuditTrail(role);

  // An empty spec for a non-owner as well as for no context at all — the same
  // shape `useShares` uses for `listShares`, and for the same class of reason:
  // subscribing anyway would trade a plain "only an owner sees this" sentence
  // for a query this console must not be sending in the first place.
  //
  // `workspaceId`, `isOwner` and `auditOpen` are the only dependencies, and
  // `api.…` is reached for *inside* the memo. See `./querySpec.ts`.
  //
  // `events` is in the spec only while the Activity section is open; Convex
  // drops the subscription when the key leaves it. `billing` stays for every
  // owner regardless, for the deletion card below.
  const spec = useMemo<RequestForQueries>(() => {
    if (workspaceId === null || !isOwner) return EMPTY_QUERY_SPEC;
    return {
      ...(auditOpen
        ? {
            events: {
              query: api.functions.audit.listEvents,
              args: { workspaceId, limit: AUDIT_LIMIT },
            },
          }
        : {}),
      /*
        Only for the one fact the deletion card needs: whether the bucket
        behind this workspace is one we run. The plan itself is Premium's
        business and `usePremium` subscribes to the same query when that
        section is open — Convex serves one subscription for both, and
        deriving it here instead from a bucket name would be a second answer
        to a question the control plane already answers.
      */
      billing: {
        query: api.functions.billing.status,
        args: { workspaceId },
      },
    };
  }, [workspaceId, isOwner, auditOpen]);

  const results = useQueries(spec);
  const raw = results.events;
  const events = usable<ConsoleAuditEvent[]>(raw) ?? [];
  const failed = raw instanceof Error ? raw : null;

  const billing = usable<{ storageIsManaged: boolean }>(results.billing);

  const exportEncryptionKeys = useAction(api.functions.encryptionKeys.exportEncryptionKeys);
  const convex = useConvex();

  const deleteWorkspace = useCallback(
    async (confirmSlug: string): Promise<void> => {
      if (workspaceId === null) return;
      await convex.mutation(api.functions.account.deleteWorkspace, {
        workspaceId,
        confirmSlug,
      });
    },
    [convex, workspaceId],
  );

  /*
    Absent for anyone who is not an owner — the same rule `keyExport` follows,
    and `deleteWorkspace` is owner-only on the backend. Present-but-`blocked`
    is the other state, and it is deliberately not the same thing: a workspace
    on storage we run, or a personal workspace, has a *reason* worth saying rather than a
    control worth hiding.
  */
  const deletion: WorkspaceDeletion | undefined = useMemo(() => {
    if (workspaceId === null || !isOwner || slug === undefined) return undefined;
    /*
      And not until the plan has answered. `deletionBlockedReason` treats an
      unanswered question as a refusal, which is the right default for a
      function that could be called from anywhere — but drawing that refusal
      here would flash a warning on every load before the answer lands. No
      card is the honest version of "we do not know yet", and it becomes one
      the moment the query resolves.
    */
    if (billing === undefined) return undefined;
    return {
      slug: slug.replace(/^@/, ""),
      blocked: deletionBlockedReason({
        kind,
        storageIsManaged: billing?.storageIsManaged,
      }),
      delete: deleteWorkspace,
    };
  }, [workspaceId, isOwner, slug, kind, billing, deleteWorkspace]);

  // Absent, not disabled, and absent as a whole object — the rule
  // `StorageActions` states, applied to a control that hands somebody a
  // context's AES key material in the clear.
  const keyExport: KeyExportAction | undefined = useMemo(() => {
    if (workspaceId === null || !isOwner) return undefined;
    return {
      export: async (): Promise<KeyExportDocument | null> => {
        const raw: RawKeyExport | null = await exportEncryptionKeys({ workspaceId });
        if (raw === null) return null;
        return buildKeyExportDocument(workspaceId, raw, Date.now());
      },
    };
  }, [workspaceId, isOwner, exportEncryptionKeys]);

  return {
    audit: {
      events,
      // A query that threw is an answer, not a wait. And a non-owner, or an
      // owner with the section closed, is never "loading": there is nothing
      // being asked for on their behalf.
      loading: workspaceId !== null && isOwner && auditOpen && raw === undefined,
      failure: failed === null ? null : describeQueryFailure(failed, "the audit trail"),
      readOnlyReason:
        workspaceId === null || isOwner
          ? undefined
          : "Only an owner of this context can see its audit trail.",
    },
    keyExport,
    deletion,
  };
}
