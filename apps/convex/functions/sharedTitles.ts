/**
 * Shared with me's titles from each workspace object, where the shared notes live there (decided by the owner,
 * 2026-11-02; `docs/decisions/storage-and-credentials/facts-in-objects.md`).
 *
 * `shares.listSharedWithMe` is a live query, and a query cannot ask an object, so its titles come from the control
 * plane's copy of the notes' facts. This action answers the same titles from the objects, read at each note's
 * current text, and the app shows them over the list's own (`apps/mobile/features/console/shared/useSharedWithMe.ts`).
 *
 * With `hidden`, it also names the listed grants that the object judging their workspace refuses (SUPA-93 step 2,
 * `lib/shares/sharedWithMeNow.ts`), and the app leaves them out: a grant the owner took back in the object leaves the
 * list though Convex's copy still names it. Only where the object judges (`shares.grants-from-object` on, or the tree
 * copy stopped); otherwise nothing is named.
 *
 * It takes no paths from the caller. The list is built again here for the signed-in person (`sharedWithUser`), and
 * only the notes it says may be titled are asked about: a share's note as `readThroughShare` would open it, a grant's
 * as `guestCanSee` already did. So this answers nothing the list itself would not.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, internalQuery } from "../_generated/server";
import { requireAuthId } from "./lib/signedIn";
import { objectFactRows, objectPropsAt } from "./lib/nodes/objectFacts";
import { titleFromProps, type TitleAsk } from "./lib/shares/inboxTitle";
import { sharedWithUser } from "./lib/shares/recipients";
import { grantsTheObjectsRefuse, type ListedGrant } from "./lib/shares/sharedWithMeNow";

const askValidator = v.object({ workspaceId: v.id("workspaces"), path: v.string() });
const titleValidator = v.object({ workspaceId: v.id("workspaces"), entryPath: v.string(), title: v.string() });
const grantValidator = v.object({ workspaceId: v.id("workspaces"), noteId: v.string() });

type Title = { workspaceId: Id<"workspaces">; entryPath: string; title: string };

/** The notes in the caller's list whose titles may be told; with `grants`, also the grants it lists. */
export const titleAsks = internalQuery({
  args: { grants: v.optional(v.literal(true)) },
  returns: v.union(v.array(askValidator), v.object({ asks: v.array(askValidator), grants: v.array(grantValidator) })),
  handler: async (ctx, { grants }) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    const asks: TitleAsk[] = [];
    const items = await sharedWithUser(ctx, userId, Date.now(), asks);
    if (grants !== true) return asks;
    const listed: ListedGrant[] = [];
    for (const item of items) if (item.kind === "grant") listed.push({ workspaceId: item.workspaceId, noteId: item.noteId });
    return { asks, grants: listed };
  },
});

/** Each titled note's title as its workspace object reads it now; a note it does not answer for is left out. */
export const now = action({
  args: { hidden: v.optional(v.literal(true)) },
  returns: v.union(v.array(titleValidator), v.object({ titles: v.array(titleValidator), hidden: v.array(grantValidator) })),
  handler: async (ctx, { hidden }): Promise<Title[] | { titles: Title[]; hidden: ListedGrant[] }> => {
    const userId = hidden === true ? await requireAuthId(ctx) : null;
    const answer = (await ctx.runQuery(internal.functions.sharedTitles.titleAsks, hidden === true ? { grants: true } : {})) as
      | TitleAsk[]
      | { asks: TitleAsk[]; grants: ListedGrant[] };
    const asks = Array.isArray(answer) ? answer : answer.asks;
    const byWorkspace = new Map<Id<"workspaces">, string[]>();
    for (const ask of asks) byWorkspace.set(ask.workspaceId, [...(byWorkspace.get(ask.workspaceId) ?? []), ask.path]);
    const titles: Title[] = [];
    for (const [workspaceId, paths] of byWorkspace) {
      const held = await objectPropsAt(await objectFactRows(ctx, workspaceId), paths);
      if (held === null) continue;
      for (const path of paths) {
        const title = titleFromProps(held.get(path)?.props ?? undefined);
        if (title !== null) titles.push({ workspaceId, entryPath: path, title });
      }
    }
    if (userId === null || Array.isArray(answer)) return titles;
    return { titles, hidden: await grantsTheObjectsRefuse(ctx, userId, answer.grants) };
  },
});
