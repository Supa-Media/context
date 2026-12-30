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
import { listSharedWithMeReturns, sharedWithUser } from "./lib/shares/recipients";
import { grantsTheObjectsRefuse, type ListedGrant } from "./lib/shares/sharedWithMeNow";

const askValidator = v.object({ workspaceId: v.id("workspaces"), path: v.string() });
const titleValidator = v.object({ workspaceId: v.id("workspaces"), entryPath: v.string(), title: v.string() });
const grantValidator = v.object({ workspaceId: v.id("workspaces"), noteId: v.string() });

type Items = typeof listSharedWithMeReturns.type;
type Title = { workspaceId: Id<"workspaces">; entryPath: string; title: string };

/** The notes in the caller's list whose titles may be told; with `grants`, also the grants it lists. */
export const titleAsks = internalQuery({
  args: { grants: v.optional(v.literal(true)), list: v.optional(v.literal(true)) },
  returns: v.union(v.array(askValidator), v.object({ asks: v.array(askValidator), grants: v.array(grantValidator), items: v.optional(listSharedWithMeReturns) })),
  handler: async (ctx, { grants, list }) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    const asks: TitleAsk[] = [];
    const items = await sharedWithUser(ctx, userId, Date.now(), asks);
    if (grants !== true) return asks;
    const listed: ListedGrant[] = [];
    for (const item of items) if (item.kind === "grant") listed.push({ workspaceId: item.workspaceId, noteId: item.noteId });
    return { asks, grants: listed, ...(list ? { items } : {}) };
  },
});

/** Each titled note's title as its workspace object reads it now; a note it does not answer for is left out. */
export const now = action({
  args: { hidden: v.optional(v.literal(true)), list: v.optional(v.literal(true)) },
  returns: v.union(v.object({ items: listSharedWithMeReturns }), v.array(titleValidator), v.object({ titles: v.array(titleValidator), hidden: v.array(grantValidator) })),
  handler: async (ctx, { hidden, list }): Promise<Title[] | { titles: Title[]; hidden: ListedGrant[] } | { items: Items }> => {
    // A personal object change needs the same list and the same checks as
    // title lookup. Build both from one authenticated snapshot.
    const userId = hidden || list ? await requireAuthId(ctx) : null;
    const args = list ? { grants: true, list: true } as const : hidden ? { grants: true } as const : {};
    const answer: TitleAsk[] | { asks: TitleAsk[]; grants: ListedGrant[]; items?: Items } =
      await ctx.runQuery(internal.functions.sharedTitles.titleAsks, args);
    const asks = Array.isArray(answer) ? answer : answer.asks;
    const denied = userId !== null && !Array.isArray(answer) ? await grantsTheObjectsRefuse(ctx, userId, answer.grants) : [];
    const refused = new Set(denied.map(g => g.workspaceId + "/" + g.noteId));
    const items = list && !Array.isArray(answer)
      ? answer.items?.filter(item => item.kind !== "grant" || !refused.has(item.workspaceId + "/" + item.noteId))
      : undefined;
    if (list && !items) throw new Error("Missing shared list");
    const visible = items && new Set(items.map(item => item.workspaceId + "/" + item.entryPath));
    const byWorkspace = new Map<Id<"workspaces">, string[]>();
    for (const ask of asks) {
      if (visible && !visible.has(ask.workspaceId + "/" + ask.path)) continue;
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
    if (items) {
      const byPath = new Map(titles.map(t => [t.workspaceId + "/" + t.entryPath, t.title]));
      return { items: items.map(item => {
        const title = byPath.get(item.workspaceId + "/" + item.entryPath);
        return title === undefined ? item : { ...item, title };
      }) };
    }
    return hidden ? { titles, hidden: denied } : titles;
  },
});
