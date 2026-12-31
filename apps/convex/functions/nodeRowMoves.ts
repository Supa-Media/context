/**
 * The internal functions of a row move in a keyed workspace (`lib/nodes/rowMove.ts`).
 *
 * `plan` is read before anything is carried, so the caller can decide what it
 * may do with the names (visibility, privacy). `rowMove` is the authority: it
 * re-checks everything in its own transaction and is the only writer. Both are
 * internal; a move is started through the credential barrier
 * (`lib/nodes/rowMoveStart.ts`), which has already decided the caller may make it.
 *
 * A folder over the cap moves in pages (`lib/nodes/rowMoveChunks.ts`):
 * `rowMove` moves its root and records the move, `rowMovePage` moves the next
 * page, and `continueRowMove` is the watchdog that finishes the rows when the
 * request driving them stopped. `planPage` lists such a folder's files a page
 * at a time for the caller's judgement.
 */

import type { Id } from "../_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { ROW_MOVE_MAX, applyRowMove, subtreeOf } from "./lib/nodes/rowMove";
import { archiveMoveRefusal } from "./lib/nodes/archiveTwins";
import { narrowRowsForMovesDetailed } from "./lib/nodes/setAccess";
import { clearanceOf } from "./lib/clearance";
import { canSee } from "./lib/privacy";
import { privacyEtagOf, rulesForReaders } from "./lib/nodes/readerRules";
import { chatHomesMoveRefused, holdsChatFolder, inChatHomes } from "./lib/nodes/sealedChats";
import { refreshSnapshotAfterMove } from "./lib/nodes/accessBackfill";
import { ROW_MOVE_LEASE_MS, ROW_MOVE_SETTLE_MS, drawnMoves, moveRowPage, overlapsRowMove, rowMoveOf } from "./lib/nodes/rowMoveChunks";
import { internal } from "../_generated/api";
import { folderJobsOf } from "./lib/nodes/folderJobs";
import { markArchiveTwins, twinsToFollow } from "./lib/nodes/archiveTwins";
import { liveNodeAt, nodeAt, nodePaths, pathsBuilt } from "./lib/nodes/paths";
import { HIDDEN_ASKED } from "./lib/nodes/builtJudge";

const refusalValidator = v.union(
  v.literal("not_served"),
  v.literal("busy"),
  v.literal("not_found"),
  v.literal("taken"),
  v.literal("unkeyed"),
  v.literal("too_large"),
  v.literal("rules_changed"),
  v.literal("changed"),
  v.literal("invalid"),
  v.literal("archive_stays"),
  v.literal("built_in_archived"),
);

const moveValidator = v.object({ from: v.string(), to: v.string() });

/** The keyed moves the tree draws already, oldest first: what a request's store folds through, and what a prune waits for. */
export const drawn = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(moveValidator),
  handler: async (ctx, { workspaceId }) => await drawnMoves(ctx.db, workspaceId),
});

/**
 * What a row move of `from` would touch: its kind, the live files under it
 * (the root included), and whether any is unkeyed or the name is too large.
 * Paths only; the caller checks them against the clearance.
 */
export const plan = internalQuery({
  args: { workspaceId: v.id("workspaces"), from: v.string(), to: v.optional(v.string()) },
  returns: v.object({
    kind: v.union(v.null(), v.literal("file"), v.literal("folder")),
    files: v.array(v.string()),
    /** Live rows the move renames, the name included: what the batch cap adds up. */
    rows: v.number(),
    /** The live row paths the move renames, the name included; empty when not listed. Judged for counts by the caller. */
    rowPaths: v.array(v.string()),
    unkeyed: v.boolean(),
    tooLarge: v.boolean(),
    /** The workspace builds its paths (`lib/nodes/paths.ts`): a move of any size is one row change. */
    built: v.boolean(),
    /**
     * `files` names every live file beneath. On built paths a folder of more than `ROW_MOVE_MAX` rows is not
     * listed: the caller judges what is beneath it from the rules (`builtJudge.ts`).
     */
    listed: v.boolean(),
    /** A refusal known before any row moves, when `to` was asked: into itself, sealed chat homes, the Archive fences. */
    blocked: v.union(
      v.null(),
      v.literal("invalid"),
      v.literal("archive_stays"),
      v.literal("built_in_archived"),
    ),
  }),
  handler: async (ctx, { workspaceId, from, to }) => {
    const built = await pathsBuilt(ctx.db, workspaceId);
    const subtree = await subtreeOf(ctx.db, workspaceId, from, ROW_MOVE_MAX - 1);
    if (subtree.root === null) return { kind: null, files: [], rows: 0, rowPaths: [], unkeyed: false, tooLarge: subtree.over && !built, built, listed: !subtree.over, blocked: null };
    let blocked: "invalid" | "archive_stays" | "built_in_archived" | null = null;
    if (to !== undefined) {
      if (from === to || to.startsWith(`${from}/`) || from.startsWith(`${to}/`)) blocked = "invalid";
      else if (chatHomesMoveRefused(from, to, false) && (inChatHomes(from) || inChatHomes(to) || (await holdsChatFolder(ctx, workspaceId)))) blocked = "invalid";
      else if (subtree.root.kind === "folder") blocked = await archiveMoveRefusal(ctx.db, workspaceId, subtree.root, to);
    }
    // On built paths a folder too big to list moves as one row all the same; its files are not named.
    if (built && subtree.over) return { kind: subtree.root.kind, files: [], rows: 1, rowPaths: [], unkeyed: false, tooLarge: false, built, listed: false, blocked };
    const rows = [subtree.root, ...subtree.below];
    const files = rows.filter((row) => row.kind === "file");
    return {
      kind: subtree.root.kind,
      files: files.map((row) => row.path),
      rows: rows.length,
      rowPaths: rows.map((row) => row.path),
      unkeyed: files.some((row) => row.storageKey === undefined),
      tooLarge: subtree.over,
      built,
      listed: true,
      blocked,
    };
  },
});

/** Whether a live row stands at any of `paths` (`builtJudge.ts`): a setting there still hides something. */
export const liveAmong = internalQuery({
  args: { workspaceId: v.id("workspaces"), paths: v.array(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, paths }) => {
    for (const path of paths.slice(0, HIDDEN_ASKED)) if ((await liveNodeAt(ctx.db, workspaceId, path)) !== null) return true;
    return paths.length > HIDDEN_ASKED;
  },
});

/**
 * What Archive asks of a move of `from` to `to` (`lib/nodes/archiveTwins.ts`), read before it lands: the
 * folder doing the Archive's job, and the twins in Archive that must follow the built-in folders it moves.
 */
export const archivePlan = internalQuery({
  args: { workspaceId: v.id("workspaces"), from: v.string(), to: v.string() },
  returns: v.object({
    archive: v.union(v.string(), v.null()),
    twins: v.array(v.object({ from: v.string(), to: v.string(), role: v.string() })),
  }),
  handler: async (ctx, { workspaceId, from, to }) => ({
    archive: (await folderJobsOf(ctx.db, workspaceId)).jobs.archive,
    twins: await twinsToFollow(ctx.db, workspaceId, from, to),
  }),
});

/** What lives at `path` now: a live file, a live folder, or nothing. For an Archive merge (`mergeInto`). */
export const kindAt = internalQuery({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: v.union(v.literal("file"), v.literal("folder"), v.null()),
  handler: async (ctx, { workspaceId, path }) => {
    const row = await nodeAt(ctx.db, workspaceId, path);
    return row === null || row.goneAt !== undefined ? null : row.kind;
  },
});

/** The names of the live rows directly in the folder at `path`, sorted. For an Archive merge (`mergeInto`). */
export const childNames = internalQuery({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, { workspaceId, path }) => {
    const folder = await nodeAt(ctx.db, workspaceId, path);
    if (folder === null || folder.goneAt !== undefined || folder.kind !== "folder") return [];
    const rows = await ctx.db
      .query("nodes")
      .withIndex("by_parent_name", (q) => q.eq("workspaceId", workspaceId).eq("parentId", folder._id))
      .take(ROW_MOVE_MAX);
    return rows
      .filter((row) => row.goneAt === undefined)
      .map((row) => row.name)
      .sort();
  },
});

/** Mark the folders on the way to `path`, just archived, that mirror a built-in folder (`markArchiveTwins`). */
export const markTwins = internalMutation({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, { workspaceId, path }) => await markArchiveTwins(ctx, workspaceId, path),
});

const batchMoveValidator = v.object({
  from: v.string(),
  to: v.string(),
  expectedEtag: v.optional(v.string()),
  plannedFiles: v.optional(v.array(v.string())),
  /** The rows this move counts against the batch's transaction budget. */
  countedRows: v.optional(v.number()),
  /** A hidden carry of a whole-folder archive: its inherited access is pinned on it (`narrowRowsForMoves`). */
  carry: v.optional(v.boolean()),
});

const narrowUndoValidator = v.object({
  rowId: v.id("nodes"),
  kind: v.union(v.literal("narrow"), v.literal("pin")),
  previousAccess: v.union(v.null(), v.object({ base: v.union(v.literal("private"), v.literal("team")) })),
});

/**
 * Renames the row trees of several moves in one transaction: each `applyRowMove`,
 * in order, and the rows the batch counts (`countedRows`, the caller's visible
 * rows for an archive merge) are capped together at `ROW_MOVE_MAX`.
 * A refused move throws, which takes back every move before it: a batch lands
 * whole or not at all (`lib/nodes/rowMoveBatch.ts`). The thrown error's `data`
 * says which move and why, for the caller to word.
 */
export const rowMoveBatch = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    moves: v.array(batchMoveValidator),
    privacyEtag: v.union(v.string(), v.null()),
    now: v.number(),
    /** Rows mode: each move's narrowing, judged and written in this same transaction, before its row moves. */
    narrow: v.optional(v.object({ owner: v.boolean(), names: v.array(v.string()) })),
    /** The durable batch record this group advances, patched in this same transaction once the group lands. */
    batch: v.optional(v.object({ id: v.id("rowMoves"), index: v.number(), count: v.number() })),
  },
  returns: v.array(
    v.object({
      from: v.string(),
      to: v.string(),
      rows: v.number(),
      etag: v.optional(v.string()),
      /** The narrowing this group wrote, for a rollback that happens later in the action. */
      narrowUndo: v.optional(v.array(narrowUndoValidator)),
    }),
  ),
  handler: async (ctx, { workspaceId, moves, privacyEtag: handed, now, narrow, batch }) => {
    let privacyHanded = handed;
    let narrowUndo: { rowId: Id<"nodes">; kind: "narrow" | "pin"; previousAccess: { base: "private" | "team" } | null }[] = [];
    let narrowedForMove: { rowId: Id<"nodes">; kind: "narrow" | "pin"; previousAccess: { base: "private" | "team" } | null }[][] = [];
    if (narrow !== undefined) {
      if (handed !== null && (await privacyEtagOf(ctx, workspaceId)) !== handed) {
        throw new ConvexError({ batchRefusal: true, index: 0, reason: "rules_changed" });
      }
      const narrowed = await narrowRowsForMovesDetailed(
        ctx,
        workspaceId,
        moves.map((move) => ({ from: move.from, to: move.to, ...(move.carry === true ? { carry: true } : {}) })),
        { owner: narrow.owner, names: new Set(narrow.names) },
      );
      if (narrowed.refusal !== null) throw new ConvexError({ batchNarrow: true, refusal: narrowed.refusal, index: narrowed.index });
      narrowUndo = narrowed.undoByMove.flat();
      narrowedForMove = narrowed.undoByMove;
      // The narrowing moved the access version; the rows about to move are judged against the rules it left.
      privacyHanded = await privacyEtagOf(ctx, workspaceId);
    }
    const moved = [];
    let total = 0;
    // The first move is held to the version the caller was handed. What changes the rules after it is this batch's
    // own moves, not someone else's, so the rest are not held again: rendering the rules twice a move was what
    // stopped a batch of 20 on a big workspace (2026-10-26).
    for (const [index, move] of moves.entries()) {
      const answer = await applyRowMove(ctx, {
        workspaceId,
        from: move.from,
        to: move.to,
        privacyEtag: privacyHanded,
        privacyChecked: index > 0,
        ...(move.expectedEtag === undefined ? {} : { expectedEtag: move.expectedEtag }),
        ...(move.plannedFiles === undefined ? {} : { plannedFiles: move.plannedFiles }),
        now,
        skipAccessRefresh: true,
      });
      if (!answer.ok) throw new ConvexError({ batchRefusal: true, index, reason: answer.reason });
      total += move.countedRows ?? answer.rows;
      if (total > ROW_MOVE_MAX) throw new ConvexError({ batchRefusal: true, index, reason: "too_large" });
      moved.push({
        from: move.from,
        to: move.to,
        rows: answer.rows,
        ...(answer.etag === undefined ? {} : { etag: answer.etag }),
        ...(narrowUndo.length === 0 ? {} : { narrowUndo: narrowedForMove[index] ?? [] }),
      });
    }
    // One snapshot refresh for the whole batch: a full row scan only when a moved path carries access, else one
    // version bump (the scan per move was the largest read a batch of moves made).
    await refreshSnapshotAfterMove(ctx, workspaceId, moves.flatMap((move) => [move.from, move.to]));
    if (batch !== undefined) {
      const record = await ctx.db.get(batch.id);
      if (record !== null && record.batch !== undefined) {
        await ctx.db.patch(batch.id, {
          batch: { ...record.batch, committed: batch.index + batch.count },
          updatedAt: Date.now(),
        });
      }
    }
    return moved;
  },
});

/** Renames the row tree at `from` to `to` in one transaction (`applyRowMove`). */
export const rowMove = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    from: v.string(),
    to: v.string(),
    privacyEtag: v.union(v.string(), v.null()),
    expectedEtag: v.optional(v.string()),
    plannedFiles: v.optional(v.array(v.string())),
    now: v.number(),
    maxRows: v.optional(v.number()),
    trash: v.optional(v.boolean()),
    wholeFolder: v.optional(v.boolean()),
    chunk: v.optional(v.object({ scope: v.union(v.literal("private"), v.literal("team")), grantedNames: v.array(v.string()) })),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      kind: v.union(v.literal("file"), v.literal("folder")),
      rows: v.number(),
      files: v.array(v.object({ from: v.string(), to: v.string() })),
      etag: v.optional(v.string()),
      chunked: v.optional(v.id("rowMoves")),
    }),
    v.object({ ok: v.literal(false), reason: refusalValidator, currentEtag: v.optional(v.string()) }),
  ),
  handler: async (ctx, args) => await applyRowMove(ctx, args),
});

const pairsValidator = v.array(v.object({ from: v.string(), to: v.string() }));

/** The next page of a chunked move (`moveRowPage`): what it moved, and whether the move has finished. */
export const rowMovePage = internalMutation({
  args: { id: v.id("rowMoves") },
  returns: v.object({
    state: v.union(v.literal("moving"), v.literal("done"), v.literal("rules_changed"), v.literal("gone")),
    files: pairsValidator,
    left: v.number(),
  }),
  handler: async (ctx, { id }) => await moveRowPage(ctx, id),
});

/**
 * The watchdog of a chunked move: while the request that started it keeps paging, it waits; once the
 * pages stop for a lease, it moves them itself until the move finishes. A file-mode move whose rules
 * changed waits for the move to be asked again, which carries them first (`rowMoveDrive.ts`).
 */
export const continueRowMove = internalMutation({
  args: { id: v.id("rowMoves") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const move = await ctx.db.get(id);
    if (move === null) return null;
    if (move.state === "moved") {
      // Its request never came back to settle the bucket's side: after a day the record goes, so it holds no name.
      const age = Date.now() - move.updatedAt;
      if (age >= ROW_MOVE_SETTLE_MS) await ctx.db.delete(id);
      else await ctx.scheduler.runAfter(ROW_MOVE_SETTLE_MS - age, internal.functions.nodeRowMoves.continueRowMove, { id });
      return null;
    }
    const idle = Date.now() - move.updatedAt;
    if (idle < ROW_MOVE_LEASE_MS) {
      await ctx.scheduler.runAfter(ROW_MOVE_LEASE_MS - idle, internal.functions.nodeRowMoves.continueRowMove, { id });
      return null;
    }
    // The page moves rows, which may hide them from someone: it runs from an action that tells the workspace's
    // object first (`nodeRowMovesMarked.ts`), never from here, where the object cannot be asked.
    await ctx.scheduler.runAfter(0, internal.functions.nodeRowMovesMarked.watchdogPage, { id });
    return null;
  },
});

/** The workspace a chunked move belongs to, or `null` once it is gone: what its page's mark is opened in. */
export const moveWorkspace = internalQuery({
  args: { id: v.id("rowMoves") },
  returns: v.union(v.id("workspaces"), v.null()),
  handler: async (ctx, { id }) => (await ctx.db.get(id))?.workspaceId ?? null,
});

/** A file-mode chunked move's rules were carried again: its pages compare against this version now. */
export const rowMoveRules = internalMutation({
  args: {
    id: v.id("rowMoves"),
    privacyEtag: v.union(v.string(), v.null()),
    /** A durable batch's committed count after a large move it ran landed (`rowMoveBatch.ts`). */
    batchCommitted: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { id, privacyEtag, batchCommitted }) => {
    const move = await ctx.db.get(id);
    if (move === null) return null;
    if (move.batch !== undefined && batchCommitted !== undefined) {
      await ctx.db.patch(id, { batch: { ...move.batch, committed: batchCommitted }, updatedAt: Date.now() });
      return null;
    }
    if (move.privacyEtag !== null) await ctx.db.patch(id, { privacyEtag, updatedAt: Date.now() });
    return null;
  },
});

/** The bucket-side steps of a finished chunked move are done: the record goes. */
export const rowMoveSettled = internalMutation({
  args: { id: v.id("rowMoves") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const move = await ctx.db.get(id);
    if (move !== null && (move.state === "moved" || move.batch !== undefined)) await ctx.db.delete(id);
    return null;
  },
});

/**
 * The chunked move of `from`, still moving or not yet settled: what asking for it again resumes. A moved one is
 * the bucket's side left undone by a request that stopped; asking for anything else of that name lets it go.
 */
export const rowMoveFor = internalQuery({
  args: { workspaceId: v.id("workspaces"), from: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      id: v.id("rowMoves"),
      to: v.string(),
      trash: v.boolean(),
      state: v.union(v.literal("moving"), v.literal("moved")),
      left: v.number(),
      wholeFolder: v.boolean(),
    }),
  ),
  handler: async (ctx, { workspaceId, from }) => {
    const move = await rowMoveOf(ctx.db, workspaceId, from);
    return move === null
      ? null
      : { id: move._id, to: move.to, trash: move.trash, state: move.state, left: move.left, wholeFolder: move.wholeFolder === true };
  },
});

/**
 * Whether a move of `from` to `to` touches a name a chunked move is still carrying: refused as busy before
 * anything is read at either name, which may be half-moved (`overlapsRowMove`).
 */
export const rowMoveOverlaps = internalQuery({
  args: { workspaceId: v.id("workspaces"), from: v.string(), to: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, from, to }) => await overlapsRowMove(ctx.db, workspaceId, from, to),
});

/** Rows one `planPage` reads. */
const PLAN_PAGE = 4_000;

/**
 * A page of the live files under a folder too big for `plan` (`tooLarge`), in path order after `after`:
 * what the caller judges before a chunked move, and whether any of them is unkeyed. `next` is where the
 * following page starts, or `null` at the end. Paths only.
 */
export const planPage = internalQuery({
  args: {
    workspaceId: v.id("workspaces"),
    from: v.string(),
    after: v.optional(v.string()),
    /** Judging the rows left under `from` at `to` too: whether any live row (a folder included) is hidden. */
    to: v.optional(v.string()),
    scope: v.optional(v.union(v.literal("private"), v.literal("team"))),
    names: v.optional(v.array(v.string())),
  },
  returns: v.object({ files: v.array(v.string()), unkeyed: v.boolean(), hidden: v.boolean(), next: v.union(v.string(), v.null()) }),
  handler: async (ctx, { workspaceId, from, after, to, scope, names }) => {
    const files: string[] = [];
    let unkeyed = false;
    let hidden = false;
    let last: string | null = null;
    let scanned = 0;
    const judged = to === undefined || scope === undefined ? null : await rulesForReaders(ctx, workspaceId);
    const clearance = scope === undefined ? null : clearanceOf(scope, names ?? []);
    const whole = await (
      await nodePaths(ctx.db, workspaceId)
    ).walk(from, after, (row) => {
      if (scanned >= PLAN_PAGE) return false;
      scanned += 1;
      last = row.path;
      if (row.goneAt !== undefined) return;
      if (judged !== null && clearance !== null && to !== undefined && !hidden) {
        const there = `${to}${row.path.slice(from.length)}`;
        if (
          !canSee(row.path, clearance.scope, judged.rules, judged.overrides, clearance.names) ||
          !canSee(there, clearance.scope, judged.rules, judged.overrides, clearance.names)
        ) {
          hidden = true;
        }
      }
      if (row.kind !== "file") return;
      files.push(row.path);
      if (row.storageKey === undefined) unkeyed = true;
    });
    return { files, unkeyed, hidden, next: whole ? null : last };
  },
});
