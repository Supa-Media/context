/**
 * Bug reports filed by texting Tex land as notes in the pinned context, under
 * its Areas folder's `tex-bugs/`, rather than in Sentry (decided by the
 * owner, 2026-10-18; `docs/decisions/texting-assistant.md`).
 *
 * `destination` is the one read deciding where: the pinned context, and whether
 * the reporter is on the team (a real membership) or a user (reach through the
 * pin alone); its workspace object says which folder does its Areas job. `null` where the
 * deployment has no pinned context, a self-hosted one, and the report goes to
 * Sentry as every other report does.
 *
 * `fileBugNote` writes it, and only where nobody reaching the context through
 * the pin can read it: a report a pin reader could open would hand one
 * person's texts to every account. Checked before the write, never after, at
 * the clearance every pin reader holds (`lib/pinnedReaders.ts`), and refused
 * rather than written when the folder has been opened to All Context users.
 *
 * The team reads every report (decided by the owner, 2026-10-19: "bug reports
 * should be team accessible"). `team` there means the context's real members,
 * as everywhere, so the note's base is set to `team`, in its workspace object,
 * and it is given no `accounts` grant. One that is rewritten whole keeps whoever
 * its owner opened it to since.
 */

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalQuery, type ActionCtx } from "../_generated/server";
import { usernameOf } from "./lib/adminFns/people";
import { TEXTS_CLIENT_ID } from "./lib/feedback/agentReport";
import { bugFolder, bugNotePath, renderBugNote, type BugNoteDetails } from "./lib/feedback/bugNote";
import { objectFactRows, objectJobs } from "./lib/nodes/objectFacts";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { READS_AS_GUEST_NAME } from "./lib/pinnedReaders";
import { getMembership } from "./lib/workspaceAuth";
import { objectSetTier } from "./lib/nodes/objectTreeStore";
import { everyAccountNames } from "./lib/workspaceObjects/rowNames";

export const destination = internalQuery({
  args: { userId: v.id("users") },
  returns: v.union(
    v.null(),
    v.object({
      workspaceId: v.id("workspaces"),
      handle: v.union(v.string(), v.null()),
      team: v.boolean(),
    }),
  ),
  handler: async (ctx, { userId }) => {
    const pinned = await pinnedContextWorkspace(ctx);
    if (pinned === null) return null;
    const team = (await getMembership(ctx, pinned._id, userId)) !== null;
    return {
      workspaceId: pinned._id,
      handle: await usernameOf(ctx, userId),
      team,
    };
  },
});

export interface BugDestination {
  workspaceId: Id<"workspaces">;
  handle: string | null;
  team: boolean;
}

/**
 * Write one report as a note. True once it is there; false when the folder is
 * readable through the pin (nothing written) or the bucket refused it.
 */
export async function fileBugNote(
  ctx: ActionCtx,
  where: BugDestination,
  report: { message: string; texts?: string; eventId: string; now: number; details?: BugNoteDetails },
): Promise<boolean> {
  const areas = await areasFolder(ctx, where.workspaceId, "bug_note");
  if (areas === undefined) return false;
  const path = bugNotePath(bugFolder(areas, where.team), report);
  return await fileTeamNote(ctx, where, path, renderBugNote({ ...report, handle: where.handle, team: where.team }), "bug_note");
}

/** How long a report waits to learn where it goes, and as long again for who could read it there: half the gateway's 8 seconds. */
const ANSWER_MS = 2_000;

async function withinMs<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("no answer in time")), ms); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The folder doing the Areas job now, `null` for none; `undefined`, logged, where the object does not answer. */
export async function areasFolder(ctx: ActionCtx, workspaceId: Id<"workspaces">, log: string): Promise<string | null | undefined> {
  try {
    // Somebody is waiting, and the gateway gives up after 8 seconds: an answer slower than this is none, before anything
    // is written, or a report called unsent would be filed all the same and sent again.
    return (await withinMs(ANSWER_MS, (async () => await objectJobs(await objectFactRows(ctx, workspaceId)))())).jobs.areas ?? null;
  } catch {
    console.error(`${log}_folder_unknown`, { workspaceId });
    return undefined;
  }
}

/**
 * Write a note into the pinned context that the team reads and nobody reaching
 * it through the pin does: a bug report, or Tex's review of a conversation
 * (`texReviews.ts`). Checked before the write, never after, at the clearance
 * every pin reader holds, and refused (false, nothing written) when the path
 * is readable through the pin. `log` names the kind in the error lines, which
 * never carry the note's words.
 *
 * A note is created, never overwritten, unless `replace` says it is one that
 * is rewritten whole each time, as the day's scores note is: then a note
 * already there is replaced at the version the bucket reports, so the second
 * review of a day lands rather than conflicting with the first.
 */
export async function fileTeamNote(
  ctx: ActionCtx,
  where: Pick<BugDestination, "workspaceId">,
  path: string,
  text: string,
  log: string,
  options: { replace?: boolean } = {},
): Promise<boolean> {
  const workspaceId: Id<"workspaces"> = where.workspaceId;
  try {
    // As a pin reader sees it: a guest's rules, and the rows open to every account now. Nothing is filed while those
    // aren't known: the folder could be one of them.
    const open = await everyAccountNames(ctx, workspaceId, ANSWER_MS);
    if (open === null) {
      console.error(`${log}_readers_unknown`, { workspaceId });
      return false;
    }
    const seen = await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "team",
      grantedNames: [READS_AS_GUEST_NAME, ...open],
      operation: { kind: "visiblePaths", paths: [path] },
    });
    if (seen.kind !== "visiblePaths" || seen.paths.length > 0) {
      console.error(`${log}_folder_not_private`, { workspaceId });
      return false;
    }
    const write = async (expectedEtag?: string) =>
      await ctx.runAction(internal.functions.files.runFileOperation, {
        workspaceId,
        scope: "private",
        actorName: null,
        operation: { kind: "write", path, text, ...(expectedEtag === undefined ? {} : { expectedEtag }) },
      });
    try {
      await write();
    } catch (error) {
      const code = error instanceof ConvexError ? (error.data as { code?: string })?.code : undefined;
      if (options.replace !== true || code !== "CONFLICT") throw error;
      // The version an editor would read, not the conflict's raw bucket etag: once one rewrite has
      // made the note a collaboration document, the raw etag is no base it accepts, and every
      // later rewrite conflicted (the day's scores stopped after its second review, 2026-10-24 and 25).
      const current = await ctx.runAction(internal.functions.files.runFileOperation, {
        workspaceId,
        scope: "private",
        operation: { kind: "read", path },
      });
      if (current.kind !== "file") throw error;
      await write(current.etag);
    }
    // The note is filed either way; a team that cannot see it yet is a log line, not a lost note.
    // Its own catch: outside one, a throw here is read as "not sent", which releases the person's
    // budget and asks them to send the same texts again, though the note already holds them.
    try {
      // `team` is the context's real members, whoever joins later included, and never a pin reader (the module comment).
      const shared = await objectSetTier(ctx, workspaceId, { path, base: "team", kind: "file" });
      if (!shared.ok) console.error(`${log}_not_shared`, { workspaceId, code: shared.code });
      else
        await ctx.runMutation(internal.functions.audit.recordEvent, {
          workspaceId,
          actorClientId: TEXTS_CLIENT_ID,
          action: "access.base",
          paths: [path],
          details: { base: "team" },
        });
    } catch (error) {
      console.error(`${log}_not_shared`, { workspaceId, code: error instanceof ConvexError ? (error.data as { code?: string })?.code : "unknown" });
    }
    return true;
  } catch (error) {
    // Never the note's words: only that it did not land.
    console.error(`${log}_failed`, { workspaceId, code: error instanceof ConvexError ? (error.data as { code?: string })?.code : "unknown" });
    return false;
  }
}
