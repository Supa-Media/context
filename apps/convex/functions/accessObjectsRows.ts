/**
 * Convex's side of copying access into the objects, and the record of where
 * each workspace's access is read from (decided by the owner, 2026-11-01, plan
 * "Access lives in the objects"). The actions that reach the objects are
 * `accessObjects.ts`; these read the control plane's tables and write only the
 * record, on `workspaceObjectHomes` beside the notes switch (one record per
 * workspace, never a second table):
 *
 * - `access`: the workspace's members and invites.
 * - `personAccess`: a personal workspace's person (reach, "shared with me",
 *   connections), which its object also holds.
 *
 * Each is `convex` (absent), `dual` (Convex decides, changes are mirrored) or
 * `object` (the object decides).
 */

import { internal } from "../_generated/api";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type DatabaseReader, type QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { personHome } from "./lib/accessHandOff/heldGrants";
import { CONVEX_ONLY_CLIENTS } from "./lib/accessHandOff/record";
import { accessHomeOf } from "./lib/accessObjects/home";

export const accessValidator = v.union(v.literal("convex"), v.literal("dual"), v.literal("object"));
export const scopeValidator = v.union(v.literal("workspace"), v.literal("person"));
export type AccessHome = "convex" | "dual" | "object";

/** Workspaces per page of a run. */
const WORKSPACES_PER_PAGE = 25;

const tableParityValidator = v.object({ table: v.string(), convex: v.number(), object: v.number(), match: v.boolean() });
export const accessParityValidator = v.object({ at: v.number(), tables: v.array(tableParityValidator) });

async function recordOf(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<Doc<"workspaceObjectHomes"> | null> {
  return await db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/** The fields of the record one scope uses. */
const FIELDS = {
  workspace: { home: "access", since: "accessSince", backfilledAt: "accessBackfilledAt", parity: "accessParity" },
  person: { home: "personAccess", since: "personAccessSince", backfilledAt: "personBackfilledAt", parity: "personParity" },
} as const;

/** Where `workspaceId`'s access is read from, for one scope (`lib/accessObjects/home.ts`). */
export const accessOf = internalQuery({
  args: { workspaceId: v.id("workspaces"), scope: scopeValidator },
  returns: accessValidator,
  handler: async (ctx, { workspaceId, scope }) => await accessHomeOf(ctx.db, workspaceId, scope),
});

/** One scope's switch, last copy and last parity check for `workspaceId`; no record is `convex`. */
export const accessRecordFor = internalQuery({
  args: { workspaceId: v.id("workspaces"), scope: scopeValidator },
  returns: v.object({ home: accessValidator, backfilledAt: v.optional(v.number()), parity: v.optional(accessParityValidator) }),
  handler: async (ctx, { workspaceId, scope }) => {
    const record = await recordOf(ctx.db, workspaceId);
    const fields = FIELDS[scope];
    const home = (record?.[fields.home] ?? "convex") as AccessHome;
    const backfilledAt = record?.[fields.backfilledAt];
    const parity = record?.[fields.parity];
    return { home, ...(backfilledAt === undefined ? {} : { backfilledAt }), ...(parity === undefined ? {} : { parity }) };
  },
});

/** One page of every workspace, in id order. */
export const workspacesPage = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ ids: v.array(v.id("workspaces")), cursor: v.string(), done: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: WORKSPACES_PER_PAGE });
    return { ids: page.page.map((workspace) => workspace._id), cursor: page.continueCursor, done: page.isDone };
  },
});

/** Re-read the disputed copies under the same ownership rule as objectHolding.
 * Only bot helpers can outlive these grants. Machine, earlier and seat tokens
 * require a texting parent, excluded here. Never return a partial count. */
async function renewalFor(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
  ids: Id<"oauthGrants">[],
  observed?: { clientId: string; workspaceId: string; scopes: string[]; expiresAt: number }[],
): Promise<{ home: AccessHome; helpers: number } | undefined> {
  if (!ids.length || ids.length > 100 || new Set(ids).size !== ids.length) return;
  const holder = await personHome(ctx, userId);
  if (holder?.personalWorkspaceId !== workspaceId) return;
  const now = Date.now();
  let remaining = 500;
  let helpers = 0;
  if (observed && observed.length !== ids.length) return;
  for (const [index, id] of ids.entries()) {
    const grant = await ctx.db.get(id);
    if (!grant || grant.userId !== userId || grant.status !== "active" || grant.texGroup !== undefined ||
        !grant.clientId || CONVEX_ONLY_CLIENTS.has(grant.clientId) || grant.clientId === "context_console" ||
        grant.clientId.startsWith("context_bot_runner_") || !grant.scopes.length) return;
    const expiry = grant.accessTokenExpiresAt;
    if (expiry === undefined || !Number.isSafeInteger(expiry) || expiry <= 0 || expiry > now) return;
    const row = observed?.[index];
    if (row && (grant.workspaceId !== row.workspaceId || grant.clientId !== row.clientId ||
        expiry !== row.expiresAt || JSON.stringify(grant.scopes) !== JSON.stringify(row.scopes))) return;
    const children = await ctx.db.query("botHelpers").withIndex("by_parent", q => q.eq("parentGrantId", id)).take(remaining + 1);
    if (children.length > remaining) return;
    remaining -= children.length;
    for (const child of children) {
      if (!Number.isFinite(child.expiresAt) || !Number.isFinite(child.ticketExpiresAt)) return;
      if (child.expiresAt <= now) continue;
      if (child.hashedAccessToken !== undefined || (child.hashedTicket !== undefined && child.ticketExpiresAt > now)) helpers++;
    }
  }
  return { home: holder.access, helpers };
}

/**
 * Whether `workspaceId` is a personal workspace, and its person (its one owner
 * member), whose reach, connections and "shared with me" its object holds.
 * `null` for a workspace that is gone.
 */
export const workspaceFacts = internalQuery({
  args: { workspaceId: v.id("workspaces"), checkGrants: v.optional(v.array(v.id("oauthGrants"))),
    observed: v.optional(v.array(v.object({ clientId: v.string(), workspaceId: v.string(), scopes: v.array(v.string()), expiresAt: v.number() }))),
  },
  returns: v.union(v.null(), v.object({
    personal: v.boolean(),
    personId: v.union(v.id("users"), v.null()),
    renewalCheck: v.optional(v.object({ home: accessValidator, helpers: v.number() })),
  })),
  handler: async (ctx, { workspaceId, checkGrants, observed }) => {
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null) return null;
    if (workspace.kind !== "personal") return { personal: false, personId: null };
    const members = (
      await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(checkGrants ? 11 : 10)
    );
    const owners = members.slice(0, 10).filter((member) => member.role === "owner");
    // A personal workspace has exactly one owner; anything else is not copied as a person.
    const personId = owners.length === 1 ? owners[0]!.userId : null;
    const facts = { personal: true, personId };
    if (!checkGrants || !personId || members.length > 10) return facts;
    try {
      const renewalCheck = await renewalFor(ctx, workspaceId, personId, checkGrants, observed);
      return renewalCheck ? { ...facts, renewalCheck } : facts;
    } catch {
      // An ambiguous owner record or a failed read cannot establish renewal authority.
      return facts;
    }
  },
});

/** Sets one scope's switch. Only `accessObjects.setAccess` calls it, after the object took the same switch. */
export const recordAccess = internalMutation({
  args: { workspaceId: v.id("workspaces"), scope: scopeValidator, home: accessValidator, now: v.number() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, scope, home, now }) => {
    const fields = FIELDS[scope];
    const record = await recordOf(ctx.db, workspaceId);
    if (record === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "bucket", since: now, [fields.home]: home, [fields.since]: now });
    else if ((record[fields.home] ?? "convex") !== home) await ctx.db.patch(record._id, { [fields.home]: home, [fields.since]: now });
    return null;
  },
});

/** When one scope's tables were last copied whole. */
export const recordAccessCopy = internalMutation({
  args: { workspaceId: v.id("workspaces"), scope: scopeValidator, at: v.number() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, scope, at }) => {
    const record = await recordOf(ctx.db, workspaceId);
    if (record !== null) await ctx.db.patch(record._id, { [FIELDS[scope].backfilledAt]: at });
    return null;
  },
});

/** One scope's last parity check. */
export const recordAccessParity = internalMutation({
  args: { workspaceId: v.id("workspaces"), scope: scopeValidator, parity: accessParityValidator, refreshShared: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { workspaceId, scope, parity, refreshShared }) => {
    const record = await recordOf(ctx.db, workspaceId);
    if (record === null) return null;
    await ctx.db.patch(record._id, { [FIELDS[scope].parity]: parity });
    // Only the derived list can be rebuilt. Never copy over the person's
    // connections. The normal serialized push reads the latest source rows.
    if (refreshShared && scope === "person" && record.personAccess === "object" &&
        parity.tables.some((row) => row.table === "sharedToMe" && !row.match)) {
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], at: Date.now() });
      await ctx.scheduler.runAfter(0, internal.functions.accessObjectPush.drain, { workspaceId });
    }
    return null;
  },
});
