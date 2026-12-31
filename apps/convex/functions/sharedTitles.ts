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
 * list though Convex's copy still names it. Only where the object judges (a workspace on its object); otherwise nothing is named.
 *
 * With `hidden` or `list` it also finds the grants the workspace objects hold (`lib/shares/objectGrants.ts`): in
 * `found`, for the app to add to its live list, or already in `items`. Convex's own rows stopped changing when access
 * moved to the objects, so without them nothing shared by name since then would be listed.
 *
 * It takes no paths from the caller. The list is built again here for the signed-in person (`sharedWithUser`), and
 * only the notes it says may be titled are asked about: a share's note as `readThroughShare` would open it, a grant's
 * as `guestCanSee` already did. So this answers nothing the list itself would not.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { action, internalQuery } from "../_generated/server";
import { requireAuthId } from "./lib/signedIn";
import { objectFactRows, objectPropsAt } from "./lib/nodes/objectFacts";
import { sharerName, titleFromProps, type TitleAsk } from "./lib/shares/inboxTitle";
import { grantedItemValidator, type GrantedItem } from "./lib/shares/grantedInbox";
import { besideShares, grantsInObjects, withObjectGrants } from "./lib/shares/objectGrants";
import { handleForUser } from "./lib/identities";
import { personalWorkspace } from "./lib/googleSync/mailCopy";
import { listSharedWithMeReturns, sharedWithUser } from "./lib/shares/recipients";
import { grantsTheObjectsRefuse, type ListedGrant } from "./lib/shares/sharedWithMeNow";

const askValidator = v.object({ workspaceId: v.id("workspaces"), path: v.string() });
const titleValidator = v.object({ workspaceId: v.id("workspaces"), entryPath: v.string(), title: v.string() });
const grantValidator = v.object({ workspaceId: v.id("workspaces"), noteId: v.string() });

type Items = typeof listSharedWithMeReturns.type;
/** Names for what an object answered in ids: the workspaces and accounts that exist, the rest left out. */
const aboutValidator = v.object({
  workspaces: v.array(v.object({ workspaceId: v.id("workspaces"), slug: v.string(), displayName: v.string(), workspaceKind: v.union(v.literal("personal"), v.literal("shared")) })),
  people: v.array(v.object({ userId: v.id("users"), handle: v.union(v.string(), v.null()), name: v.union(v.string(), v.null()) })),
});
type About = typeof aboutValidator.type;

async function aboutIds(ctx: QueryCtx, ids: { workspaces: string[]; people: string[] }): Promise<About> {
  const about: About = { workspaces: [], people: [] };
  for (const named of ids.workspaces) {
    const id = ctx.db.normalizeId("workspaces", named);
    const workspace = id === null ? null : await ctx.db.get(id);
    if (workspace !== null) about.workspaces.push({ workspaceId: workspace._id, slug: workspace.slug, displayName: workspace.displayName, workspaceKind: workspace.kind });
  }
  for (const named of ids.people) {
    const userId = ctx.db.normalizeId("users", named);
    if (userId !== null) about.people.push({ userId, handle: await handleForUser(ctx, userId), name: await sharerName(ctx, userId) });
  }
  return about;
}

type Title = { workspaceId: Id<"workspaces">; entryPath: string; title: string };

/** The notes in the caller's list whose titles may be told; with `grants`, also the grants it lists. `about` asks only for names. */
export const titleAsks = internalQuery({
  args: { grants: v.optional(v.literal(true)), list: v.optional(v.literal(true)), about: v.optional(v.object({ workspaces: v.array(v.string()), people: v.array(v.string()) })) },
  returns: v.union(v.array(askValidator), v.object({ about: aboutValidator }), v.object({ personal: v.optional(v.union(v.id("workspaces"), v.null())), asks: v.array(askValidator), grants: v.array(grantValidator), items: v.optional(listSharedWithMeReturns) })),
  handler: async (ctx, { grants, list, about }) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    if (about !== undefined) return { about: await aboutIds(ctx, about) };
    const asks: TitleAsk[] = [];
    const items = await sharedWithUser(ctx, userId, Date.now(), asks);
    if (grants !== true) return asks;
    const listed: ListedGrant[] = [];
    for (const item of items) if (item.kind === "grant") listed.push({ workspaceId: item.workspaceId, noteId: item.noteId });
    return { asks, grants: listed, ...(list ? { items, personal: (await personalWorkspace(ctx, userId))?._id ?? null } : {}) };
  },
});

/** Each titled note's title as its workspace object reads it now; a note it does not answer for is left out. */
export const now = action({
  args: { hidden: v.optional(v.literal(true)), list: v.optional(v.literal(true)) },
  returns: v.union(v.object({ items: listSharedWithMeReturns }), v.array(titleValidator), v.object({ titles: v.array(titleValidator), hidden: v.array(grantValidator), allowed: v.array(grantValidator), found: v.array(grantedItemValidator) })),
  handler: async (ctx, { hidden, list }): Promise<Title[] | { titles: Title[]; hidden: ListedGrant[]; allowed: ListedGrant[]; found: GrantedItem[] } | { items: Items }> => {
    // A personal object change needs the same list and the same checks as
    // title lookup. Build both from one authenticated snapshot.
    const userId = await requireAuthId(ctx);
    const answer: TitleAsk[] | { about: About } | { asks: TitleAsk[]; grants: ListedGrant[]; items?: Items; personal?: Id<"workspaces"> | null } =
      await ctx.runQuery(internal.functions.sharedTitles.titleAsks, { grants: true, list: true });
    if (Array.isArray(answer) || "about" in answer || !answer.items) throw new Error("Missing shared list");
    const { asks, grants } = answer;
    const [denied, held] = await Promise.all([
      grantsTheObjectsRefuse(ctx, userId, grants),
      hidden || list ? grantsInObjects(ctx, userId, answer.personal ?? null) : [],
    ]);
    const found = besideShares(held, answer.items);
    const refused = new Set(denied.map(g => g.workspaceId + "/" + g.noteId));
    const items = answer.items.filter(item => item.kind !== "grant" || !refused.has(item.workspaceId + "/" + item.noteId));
    const visible = new Set(items.map(item => item.workspaceId + "/" + item.entryPath));
    const byWorkspace = new Map<Id<"workspaces">, string[]>();
    for (const ask of asks) {
      if (!visible.has(ask.workspaceId + "/" + ask.path)) continue;
      byWorkspace.set(ask.workspaceId, [...(byWorkspace.get(ask.workspaceId) ?? []), ask.path]);
    }
    const titles: Title[] = [];
    for (const [workspaceId, paths] of byWorkspace) {
      const held = await objectPropsAt(await objectFactRows(ctx, workspaceId), paths);
      if (held === null) continue;
      for (const path of paths) {
        const title = titleFromProps(held.get(path)?.props ?? undefined);
        if (title !== null) titles.push({ workspaceId, entryPath: path, title });
      }
    }
    if (list) {
      const byPath = new Map(titles.map(t => [t.workspaceId + "/" + t.entryPath, t.title]));
      return { items: withObjectGrants(items.map(item => {
        const title = byPath.get(item.workspaceId + "/" + item.entryPath);
        return title === undefined ? item : { ...item, title };
      }), found) };
    }
    const allowed = grants.filter(g => !refused.has(g.workspaceId + "/" + g.noteId));
    return hidden ? { titles, hidden: denied, allowed, found } : titles;
  },
});
