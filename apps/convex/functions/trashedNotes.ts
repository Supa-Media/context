/**
 * Where an open note went when it was moved to the trash, and who moved it:
 * what the editor needs to show the note as trashed in place, with Restore
 * (Dev2, 2026-10-14, design A in project file `trashed-note/`).
 *
 * The workspace object answers, from its own rows and rules
 * (`apps/mcp/src/workspaceStore/trashList.js`, `trashedPlace`): the note
 * trashed on its own, or inside a folder that was, newest first, and only for a
 * note this caller may see.
 *
 * `eraseAt` is when the trash is emptied of it (`trash.ts`): shown on the note,
 * so nothing is erased that its reader was not told about first.
 *
 * `readTrashedNote` is the same answer with the note's text, for a note
 * opened by an address that outlived it (a reload on `?note=`).
 */

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, type ActionCtx, internalQuery, query, type QueryCtx } from "../_generated/server";
import { clearanceOf } from "./lib/clearance";
import { callerId, personalNameFor, resolveFileAccess } from "./lib/filesFns/access";
import type { OperationResult } from "./lib/filesFns/operationTypes";
import { normalizePath } from "./lib/fileOps/paths";
import { trashEntryOf } from "./lib/nodes/trashTrail";
import { audienceOfNames } from "./lib/pinnedReaders";
import { isIdKey } from "../../mcp/src/privacy/engine.js";
import { eraseAtOf, stampFolderOf, stampTimeOf } from "./lib/trash/bin";
import { touchesChatHomes } from "./lib/nodes/sealedChats";
import { fileAccessOf } from "./lib/filesFns/fileAccess";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { onObject } from "./lib/workspaceObjects/home";

const answerValidator = v.union(
  v.null(),
  v.object({
    /** The trash key Restore takes back from. */
    trash: v.string(),
    at: v.number(),
    /** Whether the caller moved it there. */
    byYou: v.boolean(),
    /** "@ana", or `null` when the mover has no personal workspace. */
    byName: v.union(v.string(), v.null()),
    /** When it is erased for good (`trash.ts`), or `null` for a trash this does not erase. */
    eraseAt: v.union(v.number(), v.null()),
  }),
);

type Answer = { trash: string; at: number; byYou: boolean; byName: string | null; eraseAt: number | null } | null;

/** What the trail says of `path`, judged by nobody yet. */
async function trailOf(ctx: QueryCtx, actorUserId: Id<"users">, workspaceId: Id<"workspaces">, path: string): Promise<Answer> {
  // A folder's trash answers for every path under it, so a path is matched only as it would be stored:
  // `secret/../launch/x.md` must not read as inside `secret` while being judged as `launch/x.md`.
  if (normalizePath(path) !== path) return null;
  const entry = await trashEntryOf(ctx.db, workspaceId, path);
  if (entry === null) return null;
  const folder = stampFolderOf(entry.trash);
  const by = entry.actorUserId;
  const stamp = folder === null ? null : stampTimeOf(folder.slice(folder.lastIndexOf("/") + 1));
  return {
    trash: entry.trash,
    at: entry.at,
    byYou: by === actorUserId,
    byName: by === undefined ? null : await personalNameFor(ctx, by),
    eraseAt: stamp !== null ? eraseAtOf(stamp) : null,
  };
}

/** The name a trashed note says moved it, by the id the object keeps. INTERNAL. */
export const trashedNoteFor = internalQuery({
  args: { by: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { by }) => {
    const userId = ctx.db.normalizeId("users", by);
    return userId === null ? null : await personalNameFor(ctx, userId);
  },
});

/** A trashed note as the object places it (`apps/mcp/src/workspaceStore/trashList.js`, `trashedPlace`). */
type Place = { trash: string; at: number; eraseAt: number; by: string | null; key: string | null };

/**
 * Where the note went, by the object's word: it judges the caller by the setting the note took to the trash, as its
 * Trash list does. `null` for one never trashed, back since, or not this caller's to see. Throws where it cannot say.
 */
async function placeOf(ctx: ActionCtx, workspaceId: Id<"workspaces">, path: string) {
  const actorUserId = await callerId(ctx);
  const { scope, grantedNames } = await fileAccessOf(ctx, { actorUserId, workspaceId, minimum: "member" });
  const access = { scope, grantedNames };
  if (normalizePath(path) !== path || audienceOfNames(grantedNames) === "guest") return { actorUserId, access, place: null };
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "trashedNote" });
  const answer = (await client?.trash.place({ path, scope, groups: [...clearanceOf(scope, grantedNames).names], audience: "member", userId: actorUserId }).catch(() => null)) as
    { served?: boolean; behind?: boolean; place?: Place | null } | null | undefined;
  if (answer?.served !== true || answer.behind === true || answer.place === undefined) {
    // No storage yet: nothing was ever trashed.
    if (!(await onObject(ctx, workspaceId))) return { actorUserId, access, place: null };
    throw new ConvexError({ code: "CONFLICT", message: "The trash can't be read right now. Try again in a moment." });
  }
  return { actorUserId, access, place: answer.place };
}

/** An owner sees everything but a sealed chat home (`lib/nodes/sealedChats.ts`). */
const needsNoRules = (scope: "private" | "team", path: string) => scope === "private" && !touchesChatHomes(path);

/**
 * Where the note went, as installed apps from before Dec 31 2026 ask it (`readTrashedNote` with `where` now). A query cannot ask the workspace's object,
 * so anybody who must be judged is told nothing, which reads as the note being gone.
 */
export const trashedNote = query({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: answerValidator,
  handler: async (ctx, { workspaceId, path }) => {
    const actorUserId = await callerId(ctx);
    const { scope } = await resolveFileAccess(ctx, { actorUserId, workspaceId, minimum: "member" });
    return needsNoRules(scope, path) ? await trailOf(ctx, actorUserId, workspaceId, path) : null;
  },
});

/**
 * The trashed note's text, read-only, at the key the object names: never a key
 * a client sends. A note never trashed, one this caller may not see, and one
 * the trash no longer holds are all the same "not found", the answer
 * `readNote` gives a note that does not exist.
 *
 * With `where`, only where it went and no text: `null` for a note never trashed, back since, or not this caller's to see.
 */
export const readTrashedNote = action({
  args: { workspaceId: v.id("workspaces"), path: v.string(), where: v.optional(v.literal(true)) },
  returns: v.object({ path: v.string(), text: v.string(), encrypted: v.boolean(), where: v.optional(answerValidator) }),
  handler: async (ctx, { workspaceId, path, where }): Promise<{ path: string; text: string; encrypted: boolean; where?: Answer }> => {
    const { actorUserId, access, place } = await placeOf(ctx, workspaceId, path);
    if (where === true) {
      if (place === null) return { path, text: "", encrypted: false, where: null };
      const { trash, at, eraseAt, by } = place;
      const byName: string | null = by === null ? null : await ctx.runQuery(internal.functions.trashedNotes.trashedNoteFor, { by });
      return { path, text: "", encrypted: false, where: { trash, at, eraseAt, byYou: by === actorUserId, byName } };
    }
    if (place === null || !isIdKey(place.key)) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    const read = (await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId,
      ...access,
      operation: { kind: "readTrashed", path, trash: place.trash, key: place.key! },
    })) as Extract<OperationResult, { kind: "trashedText" }>;
    return { path: read.path, text: read.text, encrypted: read.encrypted };
  },
});
