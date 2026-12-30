/**
 * The share dialog's "who has access" list, read from the workspace object (`files.share-cards-in-objects`).
 *
 * `nodesAccess.shareList` reads Convex's tree copy. Behind the flag, the app asks `shareListNow` once per change
 * instead of holding that live query: the object answers the row's own setting or the nearest folder's
 * (`shares.list`), and this action composes the same list `shareListHandler` gives, from the same frame (owner
 * check, access version, domains) and the same `entriesOf`. The app keeps the live query until the first served
 * answer, and falls back to it whenever the flag is off, the object does not serve, or the ask fails.
 *
 * Asked with `opening`, `shareListNow` says instead who a copy, a move or an archive would newly open something to,
 * before it is made (`lib/nodes/opening.ts`). Any member may ask that; only an owner is told names.
 *
 * Owner only otherwise. A caller who is not the owner gets `list: null`, as the live query gives; a flag that is off, or a
 * workspace the object does not serve, gets `served: false`, which sends the app back to the live query.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, internalQuery } from "../_generated/server";
import { getAuthUserId } from "./lib/signedIn";
import { flagOnFor } from "./lib/featureFlags";
import { SHARE_CARDS_IN_OBJECTS_FLAG as SHARE_CARDS_FLAG } from "./lib/shares/shareCardsFlag";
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

/** Whether the list is the object's to give this person: `null` for a non-owner, `{on:false}` with the flag off. */
export const shareListFrame = internalQuery({
  args: { workspaceId: v.id("workspaces"), userId: v.id("users") },
  returns: v.union(
    v.null(),
    v.object({ on: v.literal(false) }),
    v.object({ on: v.literal(true), version: v.number(), domains: v.array(v.string()) }),
  ),
  handler: async (ctx, { workspaceId, userId }) => {
    const frame = await shareFrameOf(ctx, workspaceId, userId);
    if (frame === null) return null;
    if (!(await flagOnFor(ctx, userId, SHARE_CARDS_FLAG))) return { on: false as const };
    return { on: true as const, version: frame.version, domains: frame.domains };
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

/** The row's list from the object, composed as `shareListHandler` composes it; `served: false` where Convex must answer. */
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
    if (!frame.on) return unserved;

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
