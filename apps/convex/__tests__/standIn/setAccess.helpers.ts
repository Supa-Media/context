/**
 * Access written on Convex's rows, as production did until workspaces kept it in their object
 * (`apps/mcp/src/workspaceStore/accessWrite.js`), loaded in the tests as `functions/testAccess` (`test.setup.ts`).
 */
import { v } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import { internalMutation } from "../../functions/lib/rowWatch/mutations";
import type { Doc, Id } from "../../_generated/dataModel";
import { scanAccessRows } from "../../functions/lib/nodes/accessRows";
import { setAccessRow, type GranteeInput, type SetAccessAnswer } from "../../functions/lib/nodes/setAccess";
import { pinnedContextWorkspace } from "../../functions/lib/pinnedContext";
import { pinReadersAreGuests } from "../../functions/lib/pinnedReaders";
import { renderAccess } from "../../functions/lib/nodes/rowAccess";
import { visibilityOf } from "../../functions/lib/privacy";
import { nodeAt } from "../../functions/lib/nodes/paths";
import { listForTier, type BuiltIn } from "./membersPosition.helpers";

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
 * The base and built-in grant a tier means (`lib/nodes/membersPosition.ts`). `team` in the pinned workspace is Members:
 * plain `team` once the pin readers read as guests, the old position (base `private` plus the members grant) until then.
 */
async function positionOf(ctx: MutationCtx, args: { workspaceId: Id<"workspaces">; tier: "private" | "team" }): Promise<{ tier: "private" | "team"; builtIn: BuiltIn }> {
  if (args.tier !== "team") return { tier: args.tier, builtIn: null };
  const pinned = await pinnedContextWorkspace(ctx);
  if (pinned === null || pinned._id !== args.workspaceId || (await pinReadersAreGuests(ctx.db))) return { tier: "team", builtIn: null };
  return { tier: "private", builtIn: "members" };
}

/** A base and list on Convex's own rows, for the worlds without a workspace object (`../rowAccess.helpers.ts`). */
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
