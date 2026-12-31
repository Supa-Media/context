/**
 * Access on the tree's rows, in rows mode (`nodeMigration.accessSource` =
 * `rows`): the writes that replace the rules' `privacy.md` for an owner, and
 * the switch's answer to the callers that ask whether rows are the truth.
 *
 * All internal. People change who can see something in the workspace's object
 * (`apps/mcp/src/workspaceStore/accessWrite.js`); the gateway reaches `setAccess`
 * through `/gateway/privacy`, which checks the person's grant first. Nothing here
 * answers outside rows mode with a write: that would leave rows the rules do
 * not read.
 */

import { v } from "convex/values";
import { internalQuery, query, type MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { Doc, Id } from "../_generated/dataModel";
import { addGranteesHandler } from "./lib/nodes/addGrantees";
import { granteeRequestValidator, setGranteesAnswerValidator } from "./lib/nodes/setGrantees";
import { refreshSnapshot } from "./lib/nodes/accessBackfill";
import { ACTIVITY_PATH } from "@context/shared/src/activity.cjs";
import { scanAccessRows } from "./lib/nodes/accessRows";
import { livePending } from "./lib/nodes/pendingAccess";
import { setAccessRow, type SetAccessAnswer, type GranteeInput } from "./lib/nodes/setAccess";
import { listForTier, type BuiltIn } from "./lib/nodes/membersPosition";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { pinReadersAreGuests } from "./lib/pinnedReaders";
import { renderAccess } from "./lib/nodes/rowAccess";
import { visibilityOf } from "./lib/privacy";
import { exportLineValidator, labelledLines, settingValidator } from "./lib/nodes/exportAccessRows";
import { nodeAt } from "./lib/nodes/paths";

const roleValidator = v.union(v.literal("view"), v.literal("edit"));
type RawGrantee =
  | { kind: "user"; userId: string; role: "view" | "edit" }
  | { kind: "group"; groupId: string; role: "view" | "edit" }
  | { kind: "email"; email: string; role: "view" | "edit" };

// Ids arrive as strings from the gateway: a malformed one is an answer (`INVALID`), not an argument error.
const granteeValidator = v.union(
  v.object({ kind: v.literal("user"), userId: v.string(), role: roleValidator }),
  v.object({ kind: v.literal("group"), groupId: v.string(), role: roleValidator }),
  v.object({ kind: v.literal("email"), email: v.string(), role: roleValidator }),
);
const answerValidator = v.union(
  v.object({ ok: v.literal(true), version: v.number() }),
  v.object({
    ok: v.literal(false),
    code: v.union(
      v.literal("CONFLICT"),
      v.literal("NOT_FOUND"),
      v.literal("FORBIDDEN"),
      v.literal("PENDING_FULL"),
      v.literal("INVALID"),
    ),
  }),
);

/**
 * The gateway's grantees as the rules take them: each id must be a real id of its table, or the whole list is
 * refused (`null`). `normalizeId` checks the shape only, so an id of the right shape that names nobody is
 * still `NOT_FOUND` from the rules, as it always was.
 */
function granteesOf(ctx: MutationCtx, raw: RawGrantee[]): GranteeInput[] | null {
  const out: GranteeInput[] = [];
  for (const grantee of raw) {
    if (grantee.kind === "user") {
      const userId = ctx.db.normalizeId("users", grantee.userId);
      if (userId === null) return null;
      out.push({ kind: "user", userId, role: grantee.role });
    } else if (grantee.kind === "group") {
      const groupId = ctx.db.normalizeId("workspaceGroups", grantee.groupId);
      if (groupId === null) return null;
      out.push({ kind: "group", groupId, role: grantee.role });
    } else {
      out.push({ kind: "email", email: grantee.email, role: grantee.role });
    }
  }
  return out;
}

/** Whether the rows are the truth for this deployment. */
export const rowsMode = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (): Promise<boolean> => true,
});

/** An archive's settings with each grant named (`lib/filesFns/exportAccess.ts`), for the caller it already judged. */
export const exportAccessState = internalQuery({
  args: { lines: v.array(settingValidator) },
  returns: v.array(exportLineValidator),
  handler: async (ctx, { lines }) => await labelledLines(ctx, lines),
});

/**
 * The base and list a tier leaves the row at `path`, for the console and the gateway alike. The list is kept as it is
 * (`undefined`), or rebuilt with a built-in grant set or cleared (`listForTier`). Back to inheriting only for a note
 * with no list of its own: `inherit` clears the list, and a person named on a note keeps it when the rest of the
 * workspace is let in or shut out.
 */
async function tierWrite(
  ctx: MutationCtx,
  row: Doc<"nodes">,
  position: { tier: "private" | "team"; builtIn: BuiltIn },
  inherited: string,
): Promise<{ base: "private" | "team" | "inherit"; grantees: GranteeInput[] | undefined }> {
  const own = (await ctx.db
    .query("nodeAccess")
    .withIndex("by_node", (q) => q.eq("nodeId", row._id))
    .collect()).filter((grant) => grant.source !== "share");
  const grantees = listForTier(own, position.builtIn);
  const listed = (grantees ?? own).length > 0;
  return { base: row.kind !== "folder" && position.tier === inherited && !listed ? "inherit" : position.tier, grantees };
}

/**
 * One row's base and list, for the gateway (`/gateway/privacy`, op `setAccess`). Refused outside rows mode. `tier` says
 * the base is a whole tier the person asked for (`tierWrite`), as the workspace's object takes it
 * (`apps/mcp/src/workspaceStore/accessWrite.js` `tierChange`). A path with no row yet takes `base` as it is.
 */
export const setAccess = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    base: v.union(v.literal("private"), v.literal("team"), v.literal("inherit")),
    grantees: v.optional(v.union(v.array(granteeValidator), v.literal("inherit"))),
    expectedVersion: v.optional(v.number()),
    expectedRow: v.optional(v.string()),
    saw: v.optional(v.literal("team")),
    kind: v.optional(v.union(v.literal("file"), v.literal("folder"))),
    tier: v.optional(v.union(v.literal("private"), v.literal("team"))),
    actor: v.object({ userId: v.id("users"), role: v.union(v.literal("owner"), v.literal("editor"), v.literal("member")) }),
  },
  returns: answerValidator,
  handler: async (ctx, { tier, ...args }): Promise<SetAccessAnswer> => {
    const row = tier === undefined ? null : await nodeAt(ctx.db, args.workspaceId, args.path);
    if (tier !== undefined && row !== null) {
      // An editor's `team` is the base alone, since a list is the owner's: `inherit`, which would clear one, is refused.
      if (tier === "team" && args.actor.role !== "owner") return await setAccessRow(ctx, { ...args, grantees: undefined });
      const rules = renderAccess(await scanAccessRows(ctx, args.workspaceId), "member");
      const position = await positionOf(ctx, { workspaceId: args.workspaceId, tier });
      const written = await tierWrite(ctx, row, position, visibilityOf(row.path, rules.rules) as string);
      return await setAccessRow(ctx, { ...args, ...written });
    }
    const grantees = args.grantees === undefined || args.grantees === "inherit" ? args.grantees : granteesOf(ctx, args.grantees);
    if (grantees === null) return { ok: false, code: "INVALID" };
    return await setAccessRow(ctx, { ...args, grantees });
  },
});

/**
 * A tier a file operation's own rule sets on one row, from the barrier's store (`lib/nodes/storeAuthority.ts`): a
 * copy narrowed to private, a move's destination tightened. The operation was authorized before its store was
 * opened, and only a base changes, never a list, so the write stands for an owner of the workspace. INTERNAL.
 */
export const setOperationTier = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    base: v.union(v.literal("private"), v.literal("team"), v.literal("inherit")),
    expectedVersion: v.optional(v.number()),
    expectedRow: v.optional(v.string()),
    saw: v.optional(v.literal("team")),
    kind: v.optional(v.union(v.literal("file"), v.literal("folder"))),
  },
  returns: answerValidator,
  handler: async (ctx, args): Promise<SetAccessAnswer> => {
    const members = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .collect();
    const owner = members.find((member) => member.role === "owner");
    if (owner === undefined) return { ok: false, code: "FORBIDDEN" };
    return await setAccessRow(ctx, { ...args, actor: { userId: owner.userId, role: "owner" } });
  },
});

/**
 * The activity file (`activity.md`, at the root) is private whatever its row says: it names private notes. Called
 * by the barrier after a footnote lands in it, when the rules it was written under were not private. A row that
 * is `team` goes back to `private` (its list is kept); no row means the root default, which is private.
 */
export const keepActivityPrivate = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }): Promise<null> => {
    const row = await nodeAt(ctx.db, workspaceId, ACTIVITY_PATH);
    if (row === null || row.access?.base !== "team") return null;
    await ctx.db.patch(row._id, { access: { base: "private" } });
    await refreshSnapshot(ctx, workspaceId);
    return null;
  },
});

/**
 * The base and built-in grant a tier means (`lib/nodes/membersPosition.ts`). `team` in the pinned workspace is Members:
 * plain `team` once the pin readers read as guests, the old position (base `private` plus the members grant) until then.
 */
async function positionOf(ctx: MutationCtx, args: { workspaceId: Id<"workspaces">; tier: "private" | "team" }): Promise<{ tier: "private" | "team"; builtIn: BuiltIn }> {
  if (args.tier !== "team") return { tier: args.tier, builtIn: null };
  const pinned = await pinnedContextWorkspace(ctx);
  if (pinned === null || pinned._id !== args.workspaceId || (await pinReadersAreGuests(ctx.db))) return { tier: "team", builtIn: null };
  return { tier: "private", builtIn: "members" };
}

/**
 * Website publication in rows mode (`lib/websites/publication.ts`): a folder with no base of its own takes
 * `team`, as the file's `onlyIfUnset` rule gives it; one that has a base keeps it. Its owner's list is kept.
 * A folder with no row yet takes `team` as pending access, which its row gets when it is born (`pendingAccess.ts`),
 * unless a base is already waiting for it, which is kept. No row is made here.
 */
export const ensureFolderDefault = internalMutation({
  args: { workspaceId: v.id("workspaces"), actorUserId: v.id("users"), path: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true), visibility: v.string(), changed: v.boolean() }),
    v.object({
      ok: v.literal(false),
      code: v.union(v.literal("CONFLICT"), v.literal("NOT_FOUND"), v.literal("FORBIDDEN"), v.literal("PENDING_FULL"), v.literal("INVALID")),
    }),
  ),
  handler: async (ctx, args) => {
    const row = await nodeAt(ctx.db, args.workspaceId, args.path);
    const actor = { userId: args.actorUserId, role: "owner" as const };
    if (row === null) {
      const state = await ctx.db
        .query("nodeAccessState")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
        .unique();
      const waiting = livePending(state?.pending, Date.now()).find((entry) => entry.path === args.path);
      if (waiting !== undefined) return { ok: true as const, visibility: waiting.base, changed: false };
      const pending = await setAccessRow(ctx, {
        workspaceId: args.workspaceId,
        path: args.path,
        base: "team",
        kind: "folder",
        actor,
      });
      if (!pending.ok) return { ok: false as const, code: pending.code };
      return { ok: true as const, visibility: "team", changed: true };
    }
    if (row.access?.base !== undefined) return { ok: true as const, visibility: row.access.base, changed: false };
    // A base alone: the owner's list is kept as it is.
    const answer = await setAccessRow(ctx, { workspaceId: args.workspaceId, path: args.path, base: "team", actor });
    if (!answer.ok) return { ok: false as const, code: answer.code };
    return { ok: true as const, visibility: "team", changed: true };
  },
});

/**
 * The share dialog of an app from before 2026-12-31 asks this when its workspace's object is slow, and a missing
 * function would throw as it draws. `null` is what it has answered every workspace on its object. Goes with the next
 * release of the app.
 */
export const shareList = query({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: v.null(),
  handler: () => null,
});

/**
 * People an AI client adds to one row's list, after the person said yes to it (`/gateway/privacy`, op
 * `addGrantees`; `lib/nodes/addGrantees.ts`). Adds to the list rather than replacing it. Owner only.
 */
export const addGrantees = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    entries: v.array(granteeRequestValidator),
    actor: v.object({ userId: v.id("users"), role: v.union(v.literal("owner"), v.literal("editor")) }),
  },
  returns: setGranteesAnswerValidator,
  handler: async (ctx, args) => await addGranteesHandler(ctx, args),
});
