/**
 * Old copies: the days of mail, calendar and chat, the contact pages and the
 * mail attachments Context copied into people's notes before it stopped
 * (owner, 2026-10-21: "I'm leaning toward removing everything, and adding
 * them back as needed"; boards `remove-copies` b0–b2, "go";
 * `docs/decisions/communications/live-not-copied.md`).
 *
 * They are hidden, never deleted for the person:
 *
 *  - The hourly Archive pass (or a manual `catchUp`) looks over keyed personal
 *    workspaces and schedules `hideWorkspace` for each not yet looked through
 *    and with no pass under way. Each `hideWorkspace` is one pass, and hands
 *    on to the next at once until the end, so no run nears an action's time
 *    limit and a workspace is done in minutes, not hours. A pass reads a
 *    page of rows, tells copies from the person's own notes
 *    (`lib/oldCopies/classify.ts`), and moves each copy's row to
 *    `.context/old-copies/<its path>` (`lib/oldCopies/hiding.ts`). That name
 *    is plumbing, so the tree, search and every AI drop it, as they drop the
 *    trash. Nothing is erased, and no timer ever erases it.
 *  - Download as folders still carries them, under `Old copies/`
 *    (`listForExport`, `readForExport`).
 *  - The owner may keep them hidden or delete them from Settings (`summary`,
 *    `keepCopies`, `deleteCopies`):
 *    the rows go first, then the bucket half the trash uses removes the bytes
 *    (`trashEmptying.ts`).
 *
 * Once every workspace has been looked through, each hourly pass adds only
 * one read of the hide record per completed workspace.
 */

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, internalQuery, query, type QueryCtx } from "../_generated/server";
import { mutation } from "./lib/rowWatch/mutations";
import { recordAudit } from "./lib/audit";
import { callerId, resolveFileRole } from "./lib/filesFns/access";
import { OLD_COPIES_ROOT } from "./lib/fileOps/store";
import { nodeAt, nodePaths } from "./lib/nodes/paths";
import { hideRecord } from "./lib/oldCopies/record";

/** Hidden notes one export listing names: past it, the download says it is short rather than guess. */
const EXPORT_MAX = 8_000;

/* -------------------------------------------------------------------------- */
/*                                   hiding                                   */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/*                             the Settings page                              */
/* -------------------------------------------------------------------------- */

const summaryValidator = v.union(
  v.null(),
  v.object({
    state: v.union(v.literal("hiding"), v.literal("hidden"), v.literal("deleting"), v.literal("deleted")),
    days: v.number(),
    contacts: v.number(),
    files: v.number(),
    firstDay: v.union(v.string(), v.null()),
    lastDay: v.union(v.string(), v.null()),
    /** When copying stopped and the hiding began: "Copied before" this day. */
    since: v.number(),
    /** Why hiding is waiting (a row-move refusal: `busy` or `not_served`), or `null`. */
    problem: v.union(v.string(), v.null()),
    /** The Google accounts the copies came from, for "From a and b". */
    addresses: v.array(v.string()),
  }),
);

/** Whether the caller owns the workspace: only an owner is told about, downloads or deletes old copies. */
async function ownerOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<Id<"users"> | null> {
  const actorUserId = await callerId(ctx);
  try {
    await resolveFileRole(ctx, { actorUserId, workspaceId, minimum: "owner" });
    return actorUserId;
  } catch {
    return null;
  }
}

/**
 * What the Old copies row and page say, for the owner; `null` when there is
 * nothing to say: no copies were found, or the owner already kept them hidden
 * or deleted them (board b1: "one row, gone once kept or deleted").
 */
export const summary = query({
  args: { workspaceId: v.id("workspaces") },
  returns: summaryValidator,
  handler: async (ctx, { workspaceId }) => {
    if ((await ownerOf(ctx, workspaceId)) === null) return null;
    const record = await hideRecord(ctx, workspaceId);
    if (record === null || record.keptAt !== undefined || record.state === "deleted") return null;
    // Nothing found, and nothing left to look at: there is nothing to say. While hiding, the row says so, and why it waits.
    if (record.state !== "hiding" && record.days + record.contacts + record.files === 0) return null;
    const connections = await ctx.db
      .query("googleConnections")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(20);
    return {
      state: record.state,
      days: record.days,
      contacts: record.contacts,
      files: record.files,
      firstDay: record.firstDay ?? null,
      lastDay: record.lastDay ?? null,
      since: record.startedAt,
      problem: record.state === "hiding" ? (record.problem ?? null) : null,
      addresses: [...new Set(connections.map((row) => row.address.toLowerCase()))].sort(),
    };
  },
});

/** Keep them hidden: the owner's answer, so the row goes. Nothing about the copies changes. */
export const keepCopies = mutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    if ((await ownerOf(ctx, workspaceId)) === null) throw new ConvexError({ code: "FORBIDDEN", message: "Only an owner can choose this." });
    const record = await hideRecord(ctx, workspaceId);
    if (record !== null && record.keptAt === undefined) await ctx.db.patch(record._id, { keptAt: Date.now() });
    return null;
  },
});

/**
 * Delete the old copies, for good. The owner's own press, twice, on a page
 * that said how many and that it cannot be undone. Refused until every copy
 * was hidden, so what is deleted is what the page counted.
 */
export const deleteCopies = mutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    const actorUserId = await ownerOf(ctx, workspaceId);
    if (actorUserId === null) throw new ConvexError({ code: "FORBIDDEN", message: "Only an owner can delete old copies." });
    const record = await hideRecord(ctx, workspaceId);
    if (record === null || record.state !== "hidden") {
      throw new ConvexError({ code: "NOT_READY", message: "There are no hidden copies to delete right now." });
    }
    const now = Date.now();
    await ctx.db.patch(record._id, { state: "deleting", deleteAskedAt: now });
    await recordAudit(ctx, {
      workspaceId,
      actorUserId,
      action: "file.delete",
      paths: [],
      details: { oldCopies: true, days: record.days, contacts: record.contacts, files: record.files },
    });
    // The object removes the rows (`oldCopiesObject.ts`).
    await ctx.scheduler.runAfter(0, internal.functions.oldCopiesObject.erase, { workspaceId });
    return null;
  },
});

/* -------------------------------------------------------------------------- */
/*                             Download as folders                            */
/* -------------------------------------------------------------------------- */

/** The hidden notes' names, under `.context/old-copies/`; `null` past `EXPORT_MAX`. */
export const exportPaths = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(v.null(), v.array(v.string())),
  handler: async (ctx, { workspaceId }) => {
    const paths: string[] = [];
    const whole = await (
      await nodePaths(ctx.db, workspaceId)
    ).below(OLD_COPIES_ROOT, (row) => {
      if (
        row.kind !== "file" ||
        row.goneAt !== undefined ||
        !row.path.endsWith(".md")
      )
        return;
      if (paths.length >= EXPORT_MAX) return false;
      paths.push(row.path.slice(OLD_COPIES_ROOT.length + 1));
    });
    return whole ? paths : null;
  },
});

/**
 * The hidden notes' names, for the owner's Download as folders: none for
 * anyone else, so their download is the one it always was. `null` when the
 * list would be cut short, so the download says so rather than leaving some
 * out unsaid.
 */
export const listForExport = action({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(v.null(), v.array(v.string())),
  handler: async (ctx, { workspaceId }): Promise<string[] | null> => {
    const actorUserId = await callerId(ctx);
    try {
      await ctx.runQuery(internal.functions.files.authorizeFileRole, { actorUserId, workspaceId, minimum: "owner" });
    } catch {
      return [];
    }
    return await ctx.runQuery(internal.functions.oldCopies.exportPaths, { workspaceId });
  },
});

/** Which of these names the tree holds a live hidden note at, and the key its bytes are at. */
export const heldRows = internalQuery({
  args: { workspaceId: v.id("workspaces"), paths: v.array(v.string()) },
  returns: v.array(v.object({ path: v.string(), key: v.string() })),
  handler: async (ctx, { workspaceId, paths }) => {
    const held: { path: string; key: string }[] = [];
    for (const path of paths) {
      if (!path.startsWith(`${OLD_COPIES_ROOT}/`)) continue;
      const row = await nodeAt(ctx.db, workspaceId, path);
      if (
        row !== null &&
        row.kind === "file" &&
        row.goneAt === undefined &&
        row.storageKey !== undefined
      ) {
        held.push({ path, key: row.storageKey });
      }
    }
    return held;
  },
});

const readResultValidator = v.union(
  v.object({ path: v.string(), outcome: v.literal("read"), note: v.object({ text: v.string() }) }),
  v.object({ path: v.string(), outcome: v.literal("error"), code: v.string(), message: v.string() }),
);

/** The text of up to fifty hidden notes, by the names `listForExport` gave, answered as `files.readNotes` answers. */
export const readForExport = action({
  args: { workspaceId: v.id("workspaces"), paths: v.array(v.string()) },
  returns: v.object({ results: v.array(readResultValidator) }),
  handler: async (ctx, { workspaceId, paths }): Promise<{ results: (typeof readResultValidator.type)[] }> => {
    if (paths.length > 50) throw new ConvexError({ code: "TOO_MANY", message: "Ask for at most 50 at a time." });
    // Refuses anyone but an owner, as every owner-only file action is refused.
    await ctx.runQuery(internal.functions.files.authorizeFileRole, { actorUserId: await callerId(ctx), workspaceId, minimum: "owner" });
    const answer = (await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      operation: { kind: "readOldCopies", paths },
    })) as { kind: "oldCopyTexts"; results: (typeof readResultValidator.type)[] };
    return { results: answer.results };
  },
});
