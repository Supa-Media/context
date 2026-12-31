/**
 * Where an open note went when it was moved to the trash, and who moved it:
 * what the editor needs to show the note as trashed in place, with Restore
 * (Dev2, 2026-10-14, design A in project file `trashed-note/`).
 *
 * Read from the audit trail the console's trash writes
 * (`lib/nodes/trashTrail.ts`): the note trashed on its own, or inside a folder
 * that was, newest first. Answered only for a note this caller may see,
 * judged by the setting it took to the trash (`rulesAsTrashed`). A restore made since, of the
 * note or of a folder holding it, answers `null`: the note is back.
 *
 * `eraseAt` is when the trash is emptied of it (`trash.ts`): shown on the note,
 * so nothing is erased that its reader was not told about first.
 *
 * Who may see it is the workspace object's word: its rules, not the rows Convex once kept
 * (`lib/nodes/storeAuthority.ts`).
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
import { mirrorRules } from "./lib/nodes/log";
import { objectFileKeys } from "./lib/nodes/objectFacts";
import { mirrorOfHeld } from "./lib/nodes/objectTreeStore";
import { storePrivacyAuthority } from "./lib/nodes/storeAuthority";
import { trashEntryOf } from "./lib/nodes/trashTrail";
import { audienceOfNames } from "./lib/pinnedReaders";
import { canSee } from "./lib/privacy";
import { isIdKey } from "../../mcp/src/privacy/engine.js";
import { eraseAtOf, rulesAsTrashed, stampFolderOf, stampTimeOf } from "./lib/trash/bin";
import { touchesChatHomes } from "./lib/nodes/sealedChats";
import { fileAccessOf } from "./lib/filesFns/fileAccess";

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

/** `trailOf`, for the action below, which judges it before a word of it leaves. INTERNAL. */
export const trashedNoteFor = internalQuery({
  args: { actorUserId: v.id("users"), workspaceId: v.id("workspaces"), path: v.string() },
  returns: answerValidator,
  handler: async (ctx, { actorUserId, workspaceId, path }) => await trailOf(ctx, actorUserId, workspaceId, path),
});

/** An owner sees everything but a sealed chat home (`lib/nodes/sealedChats.ts`), which `canSee` answers by name. */
const needsNoRules = (scope: "private" | "team", path: string) => scope === "private" && !touchesChatHomes(path);

/** Where the note went, for a caller who may see it, and the clearance they were judged by. */
async function answerFor(ctx: ActionCtx, workspaceId: Id<"workspaces">, path: string) {
  const actorUserId = await callerId(ctx);
  const { scope, grantedNames } = await fileAccessOf(ctx, { actorUserId, workspaceId, minimum: "member" });
  const access = { scope, grantedNames };
  const answer: Answer = await ctx.runQuery(internal.functions.trashedNotes.trashedNoteFor, { actorUserId, workspaceId, path });
  if (answer === null || needsNoRules(scope, path)) return { answer, access };
  const folder = stampFolderOf(answer.trash);
  if (folder === null) return { answer: null, access };
  // Judged by the setting it took to the trash (`rulesAsTrashed`).
  const { rules: held } = await storePrivacyAuthority(ctx, workspaceId, audienceOfNames(grantedNames));
  const { rules, overrides } = rulesAsTrashed(await mirrorRules(mirrorOfHeld(held)), folder);
  const clearance = clearanceOf(scope, grantedNames);
  return { answer: canSee(path, clearance.scope, rules, overrides, clearance.names) ? answer : null, access };
}

/**
 * Where the note went, as installed apps from before Dec 31 2026 ask it (`readTrashedNote` with `where` now). A query cannot ask the workspace's object for its
 * rules, so anybody who must be judged by them is told nothing, which reads as the note being gone.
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

/** The id key the trashed note's text is at, by the object's word, or `null`: a trash name is plumbing the store never looks up. */
async function keyOf(ctx: ActionCtx, workspaceId: Id<"workspaces">, trash: string): Promise<string | null> {
  const key = (await objectFileKeys(ctx, workspaceId, [trash.slice(0, trash.lastIndexOf("/"))])).get(trash);
  return isIdKey(key) ? key! : null;
}

/**
 * The trashed note's text, read-only, at the key the trail names: never a key
 * a client sends. A note with no trail, one this caller may not see, and one
 * the trash no longer holds are all the same "not found", the answer
 * `readNote` gives a note that does not exist.
 *
 * With `where`, only where it went and no text: `null` for a note never trashed, back since, or not this caller's to see.
 */
export const readTrashedNote = action({
  args: { workspaceId: v.id("workspaces"), path: v.string(), where: v.optional(v.literal(true)) },
  returns: v.object({ path: v.string(), text: v.string(), encrypted: v.boolean(), where: v.optional(answerValidator) }),
  handler: async (ctx, { workspaceId, path, where }): Promise<{ path: string; text: string; encrypted: boolean; where?: Answer }> => {
    const { answer, access } = await answerFor(ctx, workspaceId, path);
    if (where === true) return { path, text: "", encrypted: false, where: answer };
    if (answer === null) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    const key = await keyOf(ctx, workspaceId, answer.trash);
    const read = (await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId,
      ...access,
      operation: { kind: "readTrashed", path, trash: answer.trash, ...(key === null ? {} : { key }) },
    })) as Extract<OperationResult, { kind: "trashedText" }>;
    return { path: read.path, text: read.text, encrypted: read.encrypted };
  },
});
