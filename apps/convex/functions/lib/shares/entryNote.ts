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
import { objectRowAt } from "../nodes/objectFacts";
import { located } from "../nodes/paths";

/** Rows one stamping pass reads. */
export const STAMP_PAGE = 200;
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

/** Shares minted in these days took their id from Convex's tree copy after it had stopped changing: `repair` asks the object for each. */
const REPAIR_FROM = Date.UTC(2026, 11, 25);
const REPAIR_UNTIL = Date.UTC(2027, 0, 3);
/** How long a pass waits before asking a silent object again, and how often it does. */
const ASK_AGAIN_MS = 10 * 60_000;
const ASKS_AGAIN = 6;

const askValidator = v.object({ shareId: v.id("noteShares"), workspaceId: v.id("workspaces"), path: v.string(), kind: v.union(v.literal("file"), v.literal("folder")), mintedAt: v.number() });
export type StampAsk = Infer<typeof askValidator>;

export const stampEntryNoteIdsArgs = {
  cursor: v.optional(v.union(v.string(), v.null())),
  repair: v.optional(v.literal(true)),
  shareId: v.optional(v.id("noteShares")),
  /** The object's answers, written. `noteId: null` clears an id: nothing of that kind is at the path. */
  stamps: v.optional(v.array(v.object({ shareId: v.id("noteShares"), mintedAt: v.number(), noteId: v.union(v.string(), v.null()) }))),
};
export const stampEntryNoteIdsReturns = v.object({ asks: v.array(askValidator), next: v.union(v.string(), v.null()) });
type Page = Infer<typeof stampEntryNoteIdsReturns>;

/** The shares to ask about (one just minted, or a page of them), or the object's answers written. */
export async function stampEntryNoteIdsPage(
  ctx: MutationCtx,
  args: { cursor?: string | null; repair?: true; shareId?: Id<"noteShares">; stamps?: { shareId: Id<"noteShares">; mintedAt: number; noteId: string | null }[] },
): Promise<Page> {
  if (args.stamps !== undefined) {
    for (const { shareId, mintedAt, noteId } of args.stamps) {
      const share = await ctx.db.get(shareId);
      // Taken back or made again while the object was asked: the newer mint asks for itself.
      if (share === null || share.status !== "active" || share.createdAt !== mintedAt) continue;
      if (share.entryNoteId !== (noteId ?? undefined)) await ctx.db.patch(shareId, { entryNoteId: noteId ?? undefined });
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
    shares = args.repair ? page.page.filter((share) => share.createdAt >= REPAIR_FROM && share.createdAt < REPAIR_UNTIL) : page.page;
    next = page.isDone ? null : page.continueCursor;
  }
  const asks: StampAsk[] = [];
  const ledgers = new Map<string, ReturnType<typeof ledgerOf>>();
  for (const share of shares) {
    if (share.status !== "active") continue;
    const ledger = ledgers.get(share.workspaceId) ?? ledgerOf(await ledgerRows(ctx.db, share.workspaceId));
    ledgers.set(share.workspaceId, ledger);
    const path = forwardedSince(ledger, share.entryPath, share.createdAt);
    if (path === null) continue;
    asks.push({ shareId: share._id, workspaceId: share.workspaceId, path, kind: share.entryKind === "folder" ? "folder" : "file", mintedAt: share.createdAt });
  }
  return { asks, next };
}

/** A new share asks for its note's id at once. */
export async function scheduleStamp(ctx: MutationCtx, shareId: Id<"noteShares">): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.functions.shares.liveEntry, { shareId });
}

export const liveEntryArgs = { shareId: v.optional(v.id("noteShares")), cursor: v.optional(v.union(v.string(), v.null())), repair: v.optional(v.literal(true)), again: v.optional(v.number()) };

/** Ask each share's workspace object which note is at its path, and keep the id. A silent object is asked again later. */
export async function stampFromObjects(
  ctx: ActionCtx,
  args: { shareId?: Id<"noteShares">; cursor?: string | null; repair?: true; again?: number },
): Promise<null> {
  const { again = 0, ...page } = args;
  const { asks, next } = (await ctx.runMutation(internal.functions.shares.stampEntryNoteIds, page)) as Page;
  const stamps: { shareId: Id<"noteShares">; mintedAt: number; noteId: string | null }[] = [];
  let silent = false;
  for (const ask of asks) {
    try {
      const row = await objectRowAt(ctx, ask.workspaceId, ask.path);
      stamps.push({ shareId: ask.shareId, mintedAt: ask.mintedAt, noteId: row?.kind === ask.kind ? row.noteId : null });
    } catch {
      silent = true;
    }
  }
  if (stamps.length > 0) await ctx.runMutation(internal.functions.shares.stampEntryNoteIds, { stamps });
  if (silent && again < ASKS_AGAIN) await ctx.scheduler.runAfter(ASK_AGAIN_MS, internal.functions.shares.liveEntry, { ...args, again: again + 1 });
  if (next !== null && again === 0) await ctx.scheduler.runAfter(0, internal.functions.shares.liveEntry, { cursor: next, ...(args.repair ? { repair: true as const } : {}) });
  return null;
}
