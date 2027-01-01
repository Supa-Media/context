/**
 * A share follows its note by the note's stable id.
 *
 * A share row records the path the owner pointed at (`entryPath`) and the note's id (`entryNoteId`). The id is what
 * the share means: a rename or a move changes the path and never the id, so resolving by id reaches the note wherever
 * it is now (`objectEntry.ts`). A different note later created at the old path has a different id, so it is never
 * served through a link minted on the first one.
 *
 * Only the workspace object knows which note is at a path, and a mutation cannot ask it, so a mint writes the row with
 * no id and schedules `shares.liveEntry`, which asks and stamps. Until it lands, and for a share whose id no single
 * live row holds, the share reads by its minted path through the forwarding ledger, counting only the moves made
 * **since it was minted**: an older entry is about a note that had already left the path.
 *
 * Only the locator changes. Whether the reader may see the note is decided after this, by the live rules at `team`
 * scope (`readPath.ts`), so following a note into a private folder makes the link absent, not wider.
 */

import { v, type Infer } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { ActionCtx, DatabaseReader, MutationCtx } from "../../../_generated/server";
import { forwardedSince, ledgerOf, ledgerRows } from "../smallData/forwarding";
import { currentCover } from "./coverPicture";
import { coverInOldRows, isCoverable } from "./pageCover";
import { objectPathOf, objectRowAt } from "../nodes/objectFacts";
import { located } from "../nodes/paths";
import { forwardPath } from "../../../../mcp/src/forwarding.js";

/** Rows one stamping pass reads. */
export const STAMP_PAGE = 100;
/** Rows read for one id: the live one, and the tombstones queued moves leave holding it. */
const ID_ROWS_READ = 16;

/**
 * Where a share's note was in Convex's tree copy, for the copy of access into the person objects
 * (`accessObjects/expected.ts`) and `seatNoteShares.ts` only. A share is never read through it.
 */
export async function liveEntryOf(
  db: DatabaseReader,
  share: Pick<Doc<"noteShares">, "workspaceId" | "entryPath" | "entryNoteId" | "entryKind">,
): Promise<{ path: string; byId: boolean }> {
  const minted = { path: share.entryPath, byId: false };
  if (share.entryNoteId === undefined) return minted;
  const rows = await db
    .query("nodes")
    .withIndex("by_workspace_noteId", (q) => q.eq("workspaceId", share.workspaceId).eq("noteId", share.entryNoteId as string))
    .take(ID_ROWS_READ);
  const kind = share.entryKind === "folder" ? "folder" : "file";
  const live = rows.filter((row) => row.goneAt === undefined && row.kind === kind);
  if (live.length !== 1) return minted;
  // Where the note is now, from its parents: the name the share follows it to.
  const at = await located(db, live[0]);
  return at === null ? minted : { path: at.path, byId: true };
}

/** Shares minted in these days took their id from Convex's tree copy after it had stopped changing: `repair` checks them. */
const REPAIR_FROM = Date.UTC(2026, 11, 25);
const REPAIR_UNTIL = Date.UTC(2027, 0, 3);
/** Shares asked about at once: a silent object holds only its own few up. */
const ASKED_AT_ONCE = 20;
/** How long a pass waits before asking a silent object again, and how often it does. */
const ASK_AGAIN_MS = 10 * 60_000;
const ASKS_AGAIN = 6;

/** `held` and `left`, for `repair`: the id the share has, and where the note that had left its path before the mint went. */
const askValidator = v.object({
  shareId: v.id("noteShares"),
  workspaceId: v.id("workspaces"),
  path: v.string(),
  kind: v.union(v.literal("file"), v.literal("folder")),
  mintedAt: v.number(),
  /** A page link that may show its cover. */
  page: v.optional(v.literal(true)),
  held: v.optional(v.string()),
  left: v.optional(v.string()),
});
type StampAsk = Infer<typeof askValidator>;
/** An answer to write: `over` is the id it replaces, and `noteId: null` clears one. */
const stampValidator = v.object({ shareId: v.id("noteShares"), mintedAt: v.number(), over: v.optional(v.string()), noteId: v.union(v.string(), v.null()) });
type Stamp = Infer<typeof stampValidator>;
/** A page's newest cover (`null`: none found), for a link just stamped with the page's id. */
const coverValidator = v.object({ shareId: v.id("noteShares"), mintedAt: v.number(), noteId: v.string(), leaf: v.union(v.string(), v.null()) });
type Cover = Infer<typeof coverValidator>;

export const stampEntryNoteIdsArgs = {
  cursor: v.optional(v.union(v.string(), v.null())),
  repair: v.optional(v.literal(true)),
  shareId: v.optional(v.id("noteShares")),
  /** The share was minted a moment ago: its note is at its path, and an entry the ledger is only now writing is older. */
  now: v.optional(v.literal(true)),
  stamps: v.optional(v.array(stampValidator)),
  covers: v.optional(v.array(coverValidator)),
};
export const stampEntryNoteIdsReturns = v.object({ asks: v.array(askValidator), next: v.union(v.string(), v.null()) });
type Page = Infer<typeof stampEntryNoteIdsReturns>;
type PageArgs = { cursor?: string | null; repair?: true; shareId?: Id<"noteShares">; now?: true; stamps?: Stamp[]; covers?: Cover[] };

/** The shares to ask about (one just minted, or a page of them), or the object's answers written. */
export async function stampEntryNoteIdsPage(ctx: MutationCtx, args: PageArgs): Promise<Page> {
  if (args.stamps !== undefined) {
    for (const { shareId, mintedAt, over, noteId } of args.stamps) {
      const share = await ctx.db.get(shareId);
      // Taken back, made again or stamped while the object was asked: that later word stands.
      if (share === null || share.status !== "active" || share.createdAt !== mintedAt || share.entryNoteId !== over) continue;
      await ctx.db.patch(shareId, { entryNoteId: noteId ?? undefined, pageCover: undefined });
    }
    return { asks: [], next: null };
  }
  if (args.covers !== undefined) {
    for (const { shareId, mintedAt, noteId, leaf } of args.covers) {
      const share = await ctx.db.get(shareId);
      // A cover drawn since the link had its id is already on it, and newer than the one read.
      if (share === null || share.status !== "active" || share.createdAt !== mintedAt || share.entryNoteId !== noteId || share.pageCover !== undefined || !isCoverable(share)) continue;
      const pageCover = leaf ?? (await coverInOldRows(ctx.db, share.workspaceId, noteId));
      if (pageCover !== undefined) await ctx.db.patch(shareId, { pageCover });
    }
    return { asks: [], next: null };
  }
  let shares: Doc<"noteShares">[];
  let next: string | null = null;
  if (args.shareId !== undefined) {
    const share = await ctx.db.get(args.shareId);
    shares = share === null || share.entryNoteId !== undefined ? [] : [share];
  } else {
    const opts = { numItems: STAMP_PAGE, cursor: args.cursor ?? null };
    const page = args.repair
      ? await ctx.db.query("noteShares").paginate(opts)
      : await ctx.db.query("noteShares").withIndex("by_entryNoteId", (q) => q.eq("entryNoteId", undefined)).paginate(opts);
    // The covers links had from Convex's tree copy, kept on the links.
    for (const share of args.repair ? page.page : []) {
      if (share.status !== "active" || share.entryNoteId === undefined || share.pageCover !== undefined || !isCoverable(share)) continue;
      const pageCover = await coverInOldRows(ctx.db, share.workspaceId, share.entryNoteId);
      if (pageCover !== undefined) await ctx.db.patch(share._id, { pageCover });
    }
    shares = args.repair ? page.page.filter((share) => share.entryNoteId !== undefined && share.createdAt >= REPAIR_FROM && share.createdAt < REPAIR_UNTIL) : page.page;
    next = page.isDone ? null : page.continueCursor;
  }
  const asks: StampAsk[] = [];
  const ledgers = new Map<string, ReturnType<typeof ledgerOf>>();
  for (const share of shares) {
    if (share.status !== "active") continue;
    const ledger = ledgers.get(share.workspaceId) ?? ledgerOf(await ledgerRows(ctx.db, share.workspaceId));
    ledgers.set(share.workspaceId, ledger);
    const path = args.now ? share.entryPath : forwardedSince(ledger, share.entryPath, share.createdAt);
    if (path === null) continue;
    const ask = { shareId: share._id, workspaceId: share.workspaceId, path, kind: share.entryKind === "folder" ? ("folder" as const) : ("file" as const), mintedAt: share.createdAt, ...(isCoverable(share) ? { page: true as const } : {}) };
    if (args.repair === undefined) {
      asks.push(ask);
      continue;
    }
    // Only where nothing has left the path since the mint and something had before it: anything else is as it should be.
    const left = forwardPath(ledger, share.entryPath);
    if (path === share.entryPath && left !== null && left !== path) asks.push({ ...ask, held: share.entryNoteId, left });
  }
  return { asks, next };
}

/** A new share asks for its note's id at once. */
export async function scheduleStamp(ctx: MutationCtx, shareId: Id<"noteShares">): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.functions.shares.liveEntry, { shareId, now: true });
}

export const liveEntryArgs = {
  shareId: v.optional(v.id("noteShares")),
  now: v.optional(v.literal(true)),
  cursor: v.optional(v.union(v.string(), v.null())),
  repair: v.optional(v.literal(true)),
  again: v.optional(v.number()),
};

/** What to write for one share, or `null` to leave it as it is. Throws where its object does not answer. */
async function stampFor(ctx: ActionCtx, ask: StampAsk): Promise<Stamp | null> {
  // A repair changes an id only when it is that of the very note that had left before the mint.
  if (ask.held !== undefined && (await objectPathOf(ctx, ask.workspaceId, ask.held, ask.kind)) !== ask.left) return null;
  const row = await objectRowAt(ctx, ask.workspaceId, ask.path);
  const noteId = row?.kind === ask.kind ? row.noteId : null;
  if (noteId === null && ask.held === undefined) return null;
  return { shareId: ask.shareId, mintedAt: ask.mintedAt, ...(ask.held === undefined ? {} : { over: ask.held }), noteId };
}

/** Ask each share's workspace object which note is at its path, and keep the id. A silent object is asked again later. */
export async function stampFromObjects(ctx: ActionCtx, args: Omit<PageArgs, "stamps" | "covers"> & { again?: number }): Promise<null> {
  const { again = 0, ...page } = args;
  const { asks, next } = (await ctx.runMutation(internal.functions.shares.stampEntryNoteIds, page)) as Page;
  let silent = false;
  for (let at = 0; at < asks.length; at += ASKED_AT_ONCE) {
    const answers = await Promise.allSettled(asks.slice(at, at + ASKED_AT_ONCE).map((ask) => stampFor(ctx, ask)));
    const stamps = answers.flatMap((answer) => (answer.status === "fulfilled" && answer.value !== null ? [answer.value] : []));
    if (answers.some((answer) => answer.status === "rejected")) silent = true;
    if (stamps.length === 0) continue;
    await ctx.runMutation(internal.functions.shares.stampEntryNoteIds, { stamps });
    // Covers after the ids: one drawn meanwhile finds the link by its id.
    const covers = await Promise.all(
      asks.flatMap((ask) => {
        const noteId = ask.page ? stamps.find((stamp) => stamp.shareId === ask.shareId)?.noteId : null;
        return noteId ? [currentCover(ctx, ask.workspaceId, noteId).then((leaf): Cover => ({ shareId: ask.shareId, mintedAt: ask.mintedAt, noteId, leaf }))] : [];
      }),
    );
    if (covers.length > 0) await ctx.runMutation(internal.functions.shares.stampEntryNoteIds, { covers });
  }
  // A mint's own retry comes minutes later, when its note may have moved: it goes by the ledger.
  const { now: _now, ...later } = page;
  if (silent && again < ASKS_AGAIN) await ctx.scheduler.runAfter(ASK_AGAIN_MS, internal.functions.shares.liveEntry, { ...later, again: again + 1 });
  if (next !== null && again === 0) await ctx.scheduler.runAfter(0, internal.functions.shares.liveEntry, { cursor: next, ...(args.repair ? { repair: true as const } : {}) });
  return null;
}
