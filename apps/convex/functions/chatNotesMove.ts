/**
 * Moving group chats' old notes into their homes (Sayo and Patrick, 2026-11-30, item 5;
 * `lib/chatOldNotes.ts`, `docs/decisions/texting-assistant/chat-homes.md`).
 *
 * `tex/groups` is sealed in every workspace, so a chat's old memory and voice notes there open to nobody. Each one
 * whose chat has a home is moved into that home, where the chat's people open it, under the name a chat's carry reads
 * (`chat-<12 hex>.md`): a chat not yet carried takes its words in on its next turn. Most chats carried their bound
 * note's words before the seal; one whose history is already on its home page is not carried again. A home that
 * already holds a note by that name fails the move (`DESTINATION_EXISTS`), and nothing is lost. Notes that no chat's key names, and every workspace's shared `playbook.md`, stay where they are, sealed,
 * with no reader: nothing here deletes anything.
 *
 * Run from the `Chat notes move` workflow: first with `dryRun` (counts only, nothing written), then for real, paging
 * with the cursor until `finished`. The answer is counts and fixed codes only, never a path, a name or a key: this
 * repository is public, and so is that job's log. Running it again is safe: a note with a move under way is left to
 * it, a failed move is picked up where it stopped, and a moved note is no longer there to find. Internal only.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { chatHomeOf } from "./lib/textGroupHome";
import { OLD_NOTES_ROOT, oldNoteHash, openOldNoteMove, ownOldNote } from "./lib/chatOldNotes";

/** Workspaces looked at in one call of `run`. */
const PAGE = 25;
/** Old notes looked at in one workspace. */
const MAX_NOTES = 200;
/** The most passes one note's move may chain, as the guest folders' do. */
const MAX_PASSES = 200;

const outcome = v.union(
  v.object({ kind: v.literal("moving") }),
  v.object({ kind: v.literal("wouldMove") }),
  v.object({ kind: v.literal("moveStarted") }),
  v.object({ kind: v.literal("done") }),
  v.object({ kind: v.literal("stays") }),
  v.object({ kind: v.literal("refused"), code: v.string() }),
);

/** One page of workspaces, each with the paths of its live notes beneath `tex/groups/`. */
export const page = internalQuery({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({ workspaces: v.array(v.object({ id: v.id("workspaces"), paths: v.array(v.string()) })), cursor: v.string(), finished: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const pinned = (await pinnedContextWorkspace(ctx))?._id ?? null;
    const result = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: PAGE });
    const workspaces = [];
    for (const workspace of result.page) {
      if (workspace._id === pinned) continue;
      const rows = await ctx.db
        .query("nodes")
        .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspace._id).gte("path", OLD_NOTES_ROOT).lt("path", `${OLD_NOTES_ROOT}￿`))
        .take(MAX_NOTES);
      const paths = rows.filter((row) => row.goneAt === undefined && row.kind === "file").map((row) => row.path);
      if (paths.length > 0) workspaces.push({ id: workspace._id, paths });
    }
    return { workspaces, cursor: result.continueCursor, finished: result.isDone };
  },
});

/** One old note: left to a move under way, picked up where a failed one stopped, or a move opened for it. */
export const one = internalMutation({
  args: { workspaceId: v.id("workspaces"), path: v.string(), dryRun: v.boolean() },
  returns: outcome,
  handler: async (ctx, { workspaceId, path, dryRun }) => {
    const hash = /-([0-9a-f]{12})\.md$/.exec(path)?.[1] ?? null;
    if (hash === null) return { kind: "stays" as const };
    const candidates: Doc<"textGroups">[] = [];
    for (const chat of await ctx.db.query("textGroups").collect()) {
      if (typeof chat.groupKey === "string" && (await oldNoteHash(chat.groupKey)) === hash) candidates.push(chat);
    }
    let chat: Doc<"textGroups"> | null = null;
    for (const candidate of candidates) if ((await ownOldNote(candidate, path)) !== null) chat = candidate;
    if (chat === null) return { kind: "stays" as const };
    if ((await chatHomeOf(ctx, chat._id)) === null) return { kind: "refused" as const, code: "NO_HOME" };
    const moves = (await ctx.db.query("contextMoves").withIndex("by_chat_home", (q) => q.eq("chatHome.groupId", chat._id)).order("desc").take(50)).filter(
      (move) => move.chatHome?.oldNote === true && move.sourceWorkspaceId === workspaceId && move.from === path,
    );
    if (moves.some((move) => move.status === "moving")) return { kind: "moving" as const };
    if (moves.some((move) => move.status === "complete")) return { kind: "done" as const };
    if (dryRun) return { kind: "wouldMove" as const };
    const failed = moves.find((move) => move.status === "failed");
    if (failed !== undefined) {
      await ctx.db.patch(failed._id, { status: "moving", error: undefined, completedAt: undefined, updatedAt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.functions.contextMoves.advanceContextMove, { moveId: failed._id, passesLeft: MAX_PASSES });
      return { kind: "moveStarted" as const };
    }
    const opened = await openOldNoteMove(ctx, chat, workspaceId, path);
    if ("refused" in opened) return { kind: "refused" as const, code: opened.refused };
    await ctx.scheduler.runAfter(0, internal.functions.contextMoves.advanceContextMove, { moveId: opened.moveId, passesLeft: MAX_PASSES });
    return { kind: "moveStarted" as const };
  },
});

export type MovePage = { workspaces: number; notes: number; wouldMove: number; started: number; moving: number; done: number; stays: number; refused: Record<string, number>; cursor: string; finished: boolean };

/**
 * One page of the move. Counts only. `dryRun` writes nothing: `wouldMove` counts the notes a real run would start a
 * move for, and `stays` those no chat's key names (or a playbook). Page with `cursor` until `finished`.
 */
export const run = internalAction({
  args: { dryRun: v.boolean(), cursor: v.optional(v.string()) },
  returns: v.object({
    workspaces: v.number(),
    notes: v.number(),
    wouldMove: v.number(),
    started: v.number(),
    moving: v.number(),
    done: v.number(),
    stays: v.number(),
    refused: v.record(v.string(), v.number()),
    cursor: v.string(),
    finished: v.boolean(),
  }),
  handler: async (ctx, { dryRun, cursor }): Promise<MovePage> => {
    const found = await ctx.runQuery(internal.functions.chatNotesMove.page, { cursor });
    const counts: MovePage = { workspaces: found.workspaces.length, notes: 0, wouldMove: 0, started: 0, moving: 0, done: 0, stays: 0, refused: {}, cursor: found.cursor, finished: found.finished };
    for (const workspace of found.workspaces) {
      for (const path of workspace.paths) {
        counts.notes += 1;
        const answer: { kind: "moving" | "wouldMove" | "moveStarted" | "done" | "stays" | "refused"; code?: string } = await ctx.runMutation(
          internal.functions.chatNotesMove.one,
          { workspaceId: workspace.id as Id<"workspaces">, path, dryRun },
        );
        if (answer.kind === "refused") counts.refused[answer.code ?? "?"] = (counts.refused[answer.code ?? "?"] ?? 0) + 1;
        else if (answer.kind === "moveStarted") counts.started += 1;
        else counts[answer.kind] += 1;
      }
    }
    return counts;
  },
});
