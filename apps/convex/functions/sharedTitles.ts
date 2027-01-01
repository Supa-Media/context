/**
 * Shared with me, as the workspace objects hold it (decided by the owner, 2026-11-02;
 * `docs/decisions/storage-and-credentials/facts-in-objects.md`).
 *
 * `shares.listSharedWithMe` is a live query of the shares sent to the caller by name, and a query cannot ask an object.
 * This action adds what only the objects know: each shared note's title, read at its current text, and the grants that
 * name the caller on a note or folder (`lib/shares/objectGrants.ts`). The app shows both over the live list
 * (`apps/mobile/features/console/shared/useSharedWithMe.ts`), or asks for the whole list at once (`list`).
 *
 * It takes no paths from the caller. The shares are read again here for the signed-in person (`sharedWithUser`), and a
 * title is only ever that of the very note a share names by id: naming the person is the yes to that note
 * (`readPath.ts`), and to nothing that later took its path.
 */

import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../_generated/server";
import { action, internalQuery } from "../_generated/server";
import { requireAuthId } from "./lib/signedIn";
import { objectFactRows, objectPathOf, objectPropsAt } from "./lib/nodes/objectFacts";
import { sharerName, titleFromProps } from "./lib/shares/inboxTitle";
import { grantedItemValidator, type GrantedItem } from "./lib/shares/grantedInbox";
import { besideShares, grantsInObjects } from "./lib/shares/objectGrants";
import { isPlumbing } from "./lib/privacy";
import { inChatHomes } from "./lib/nodes/sealedChats";
import { handleForUser } from "./lib/identities";
import { personalWorkspace } from "./lib/googleSync/mailCopy";
import { listSharedWithMeReturns, sharedWithUser } from "./lib/shares/recipients";

/** Paths no share opens, whoever it names: plumbing, and a group chat's sealed home. */
const neverOpens = (path: string) => isPlumbing(path) || inChatHomes(path);

/** A shared note to title: the path its share lists it at, and its id. */
const askValidator = v.object({ workspaceId: v.id("workspaces"), path: v.string(), noteId: v.string() });
type TitleAsk = Infer<typeof askValidator>;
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

/** The shares sent to the caller, the notes among them to title, and their personal workspace. `about` asks only for names. */
export const titleAsks = internalQuery({
  args: { about: v.optional(v.object({ workspaces: v.array(v.string()), people: v.array(v.string()) })) },
  returns: v.union(
    v.object({ about: aboutValidator }),
    v.object({ items: listSharedWithMeReturns, asks: v.array(askValidator), personal: v.union(v.id("workspaces"), v.null()) }),
  ),
  handler: async (ctx, { about }) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    if (about !== undefined) return { about: await aboutIds(ctx, about) };
    const shares = await sharedWithUser(ctx, userId, Date.now());
    const asks = shares.flatMap(({ item, share }): TitleAsk[] =>
      share.entryKind === "folder" || share.entryNoteId === undefined || neverOpens(item.entryPath) ? [] : [{ workspaceId: item.workspaceId, path: item.entryPath, noteId: share.entryNoteId }],
    );
    return { items: shares.map(({ item }) => item), asks, personal: (await personalWorkspace(ctx, userId))?._id ?? null };
  },
});

/** The titles of one workspace's shared notes, each found by its id wherever it is now. A note the object does not answer for is left out. */
async function titlesIn(ctx: ActionCtx, workspaceId: Id<"workspaces">, asks: readonly TitleAsk[]): Promise<Title[]> {
  const rows = await objectFactRows(ctx, workspaceId);
  const here = await objectPropsAt(rows, asks.map(({ path }) => path));
  if (here === null) return [];
  // A note that moved since it was shared: where it is now.
  const moved = asks.filter(({ path, noteId }) => here.get(path)?.noteId !== noteId);
  const paths = await Promise.all(moved.map(({ noteId }) => objectPathOf(ctx, workspaceId, noteId, "file").catch(() => null)));
  const there = moved.length === 0 ? null : await objectPropsAt(rows, paths.filter((path): path is string => path !== null && !neverOpens(path)));
  const byId = new Map([...here.values(), ...(there?.values() ?? [])].map((note) => [note.noteId, note.props]));
  return asks.flatMap(({ path, noteId }) => {
    const title = titleFromProps(byId.get(noteId) ?? undefined);
    return title === null ? [] : [{ workspaceId, entryPath: path, title }];
  });
}

/** The titles and the grants, or, with `list`, the whole list with both in it. */
export const now = action({
  args: { hidden: v.optional(v.literal(true)), list: v.optional(v.literal(true)) },
  // `hidden` and `allowed` are what the app before 2027 reads: the live list names no grant, so there is none to leave out.
  returns: v.union(
    v.object({ items: listSharedWithMeReturns }),
    v.array(titleValidator),
    v.object({ titles: v.array(titleValidator), hidden: v.array(grantValidator), allowed: v.array(grantValidator), found: v.array(grantedItemValidator) }),
  ),
  handler: async (ctx, { hidden, list }): Promise<Title[] | { titles: Title[]; hidden: []; allowed: []; found: GrantedItem[] } | { items: Items }> => {
    const userId = await requireAuthId(ctx);
    const answer: { about: About } | { items: Items; asks: TitleAsk[]; personal: Id<"workspaces"> | null } = await ctx.runQuery(internal.functions.sharedTitles.titleAsks, {});
    if ("about" in answer) throw new Error("Missing shared list");
    const byWorkspace = new Map<Id<"workspaces">, TitleAsk[]>();
    for (const ask of answer.asks) byWorkspace.set(ask.workspaceId, [...(byWorkspace.get(ask.workspaceId) ?? []), ask]);
    const [held, ...titled] = await Promise.all([
      hidden || list ? grantsInObjects(ctx, userId, answer.personal) : [],
      ...[...byWorkspace].map(async ([workspaceId, asks]) => await titlesIn(ctx, workspaceId, asks)),
    ]);
    const titles = titled.flat();
    const found = besideShares(held, answer.items, answer.asks);
    if (list) {
      const byPath = new Map(titles.map((t) => [t.workspaceId + "/" + t.entryPath, t.title]));
      const items = answer.items.map((item) => ({ ...item, title: byPath.get(item.workspaceId + "/" + item.entryPath) ?? item.title }) as Items[number]);
      return { items: [...items, ...found].sort((a, b) => b.createdAt - a.createdAt) };
    }
    return hidden ? { titles, hidden: [], allowed: [], found } : titles;
  },
});
