/**
 * The share dialog's "who has access" list, read from the workspace object, which holds the only live copy of it.
 *
 * The app asks `shareListNow` once when the dialog opens and again after each change: the object answers the row's own
 * setting or the nearest folder's (`shares.list`), and this adds the names people are shown by (`entriesOf`). Owner
 * only: anyone else gets `list: null`. `served: false` says the object could not answer just now.
 *
 * Asked with `opening`, `shareListNow` says instead who a copy, a move or an archive would newly open something to,
 * before it is made (`lib/nodes/opening.ts`). Any member may ask that; only an owner is told names.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, internalQuery } from "../_generated/server";
import { getAuthUserId } from "./lib/signedIn";
import { objectTreeClient } from "./lib/nodes/objectTreeStore";
import { openingFor, openingOf, openingArgs, openingPeopleArgs, openingValidator, type Opening } from "./lib/nodes/opening";
import {
  entriesOf,
  governingOfObject,
  granteeValidator,
  shareEntryValidator,
  shareFrameOf,
  shareListOf,
  shareListValidator,
  type Grantee,
  type ObjectSetting,
  type ShareEntry,
  type ShareList,
} from "./lib/nodes/shareList";
import { accessRowFingerprint } from "@context/shared/src/accessRowFingerprint.cjs";


/** What the object answers for one row (`shares.list`, `apps/mcp/src/workspaceStore/api.js`). */
type ObjectShareAnswer =
  | { served: false }
  | { served: true; behind?: boolean; row: null }
  | {
      served: true;
      behind?: boolean;
      row: { kind: "file" | "folder" };
      own: ObjectSetting | null;
      inherited: (ObjectSetting & { path: string }) | null;
    };

export type ShareListAnswer = { served: boolean; list: ShareList; opening?: Opening };

/** What the control plane adds to the object's list: `null` for anyone but the owner. */
export const shareListFrame = internalQuery({
  args: { workspaceId: v.id("workspaces"), userId: v.id("users") },
  returns: v.union(
    v.null(),
    v.object({ version: v.number(), domains: v.array(v.string()) }),
  ),
  handler: async (ctx, { workspaceId, userId }) => {
    const frame = await shareFrameOf(ctx, workspaceId, userId);
    if (frame === null) return null;
    return { version: frame.version, domains: frame.domains };
  },
});

/** The owner's entries for a list of grantees the object named, as `shareList` shows them; or, with `opening`, its people. */
export const shareEntries = internalQuery({
  args: { workspaceId: v.id("workspaces"), grantees: v.array(granteeValidator), opening: v.optional(openingPeopleArgs) },
  returns: v.union(v.array(shareEntryValidator), openingValidator),
  handler: async (ctx, { workspaceId, grantees, opening }) => {
    if (opening !== undefined) return await openingOf(ctx, { workspaceId, ...opening });
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null) return [];
    return await entriesOf(ctx, workspace, grantees as Grantee[]);
  },
});

const unserved: ShareListAnswer = { served: false, list: null };

/** The row's list from the object, composed as `shareListHandler` composes it; `served: false` where it could not answer. */
export const shareListNow = action({
  args: { workspaceId: v.id("workspaces"), path: v.string(), opening: v.optional(openingArgs) },
  returns: v.object({ served: v.boolean(), list: shareListValidator, opening: v.optional(openingValidator) }),
  handler: async (ctx, { workspaceId, path, opening }): Promise<ShareListAnswer> => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return { served: true, list: null };
    if (opening !== undefined) {
      const answer = await openingFor(ctx, { workspaceId, userId, ...opening });
      return { served: true, list: null, ...(answer === null ? {} : { opening: answer }) };
    }
    const frame = await ctx.runQuery(internal.functions.nodesAccessObjects.shareListFrame, { workspaceId, userId });
    if (frame === null) return { served: true, list: null };

    const client = await objectTreeClient(ctx, workspaceId);
    if (client === null) return unserved;
    let answer: ObjectShareAnswer;
    try {
      answer = (await client.shares.list({ path })) as ObjectShareAnswer;
    } catch {
      return unserved;
    }
    if (typeof answer !== "object" || answer === null || answer.served !== true || answer.behind === true) return unserved;
    if (answer.row === null) return { served: true, list: null };

    const governing = governingOfObject({ own: answer.own ?? null, inherited: answer.inherited ?? null });
    const grantees: ShareEntry[] =
      governing.grantees.length === 0
        ? []
        : ((await ctx.runQuery(internal.functions.nodesAccessObjects.shareEntries, { workspaceId, grantees: governing.grantees })) as ShareEntry[]);
    const list = shareListOf(
      { version: frame.version, domains: frame.domains },
      answer.row.kind,
      { base: governing.base, tier: governing.tier, from: governing.from, grantees },
      // The row's own setting as the object holds it, as `ws.write.access` fingerprints it before a write.
      accessRowFingerprint(answer.own?.base ?? null, answer.own?.grantees ?? []),
    );
    return { served: true, list };
  },
});
