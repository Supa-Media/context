/**
 * The access rules as the credential barrier hands them to the store it opens
 * (`apps/mcp/src/store/privacyAuthority.js`): the workspace object's, for the reader, read once per operation
 * (a run of search by meaning's catch-up reads them again for each of its passes).
 */
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { objectRules } from "./objectTreeStore";
import type { Audience } from "./rowAccess";
import { notServed } from "./treeGate";

/** The rules a store judges by: the rows rendered for a member or a guest, with the rows' version. */
export interface HeldRules {
  etag: string;
  folders: { prefix: string; visibility: string }[];
  notes: { path: string; visibility: string }[];
  accessVersion: number;
}

export interface StorePrivacyAuthority {
  rules: HeldRules;
  /** One row's tier, set by the operation's own rule (`nodesAccess.setOperationTier`). */
  setAccess: (change: {
    path: string;
    base: string;
    expectedVersion?: number;
    expectedRow?: string;
    saw?: "team";
    kind?: string;
    grantees?: unknown;
  }) => Promise<{ ok: true; version: number } | { ok: false; code?: string }>;
}

/** How long an operation waits, a step at a time, for a change on its way to the object, before it is refused. */
const OBJECT_RULE_WAITS_MS = [250, 500, 1_000, 2_000];

/** The rules an operation judges by, from the workspace object. No answer refuses the operation: Convex's rows are never read instead. */
async function heldRules(ctx: ActionCtx, workspaceId: Id<"workspaces">, audience: Audience): Promise<HeldRules> {
  for (const wait of [...OBJECT_RULE_WAITS_MS, null]) {
    const rules = await objectRules(ctx, workspaceId, audience);
    if (rules !== null) return rules;
    if (wait !== null) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  throw await notServed(ctx, workspaceId);
}

/** `audience` is the caller's (`audienceOfNames`): a pin reader holds the rules a guest is judged by. */
export async function storePrivacyAuthority(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  audience: Audience = "member",
): Promise<StorePrivacyAuthority> {
  return {
    rules: await heldRules(ctx, workspaceId, audience),
    setAccess: async ({ path, base, expectedVersion, expectedRow, saw, kind, grantees }) => {
      // A tier only: an operation never names people, and anything else is a caller's mistake.
      if (grantees !== undefined) return { ok: false, code: "INVALID" };
      if (base !== "private" && base !== "team" && base !== "inherit") return { ok: false, code: "INVALID" };
      if (kind !== undefined && kind !== "file" && kind !== "folder") return { ok: false, code: "INVALID" };
      return await ctx.runMutation(internal.functions.nodesAccess.setOperationTier, {
        workspaceId,
        path,
        base,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
        ...(expectedRow === undefined ? {} : { expectedRow }),
        ...(saw === undefined ? {} : { saw }),
        ...(kind === undefined ? {} : { kind }),
      });
    },
  };
}
