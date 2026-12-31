/**
 * Convex written behind a workspace object's access write (`apps/mcp/src/workspaceStore/accessWrite.js`, the change
 * `{op: "access", record, objectAt}` the gateway sends through `POST /gateway/rows/mirror`,
 * `functions/lib/gatewayRoutes/rowsMirror.ts`, which calls `access` here).
 *
 * The object has already decided the change: its own rows and grant rows, its version, its rules. This applies the
 * same change to Convex's row the way `setAccessRow` (`functions/lib/nodes/setAccess.ts`) would, with the object's
 * grantees, and sets the row's `objectAt` on the object's clock, never backwards. No check of who may change what is
 * made again: the route holds the gateway secret, and the object checked before it wrote.
 *
 * Versions. The object's version is what it held when it decided (`record.baseVersion`) and the one it minted
 * (`record.version`). Convex's `nodeAccessState.version` is the one it held before this write (`heldVersion`):
 * - equal to `baseVersion`: Convex had nothing the object did not see, so the version becomes `record.version`
 *   (or one above what Convex held, if that is higher);
 * - otherwise Convex took its own access change the object has not seen, or the row came out other than the object's
 *   record (a share's grant Convex leaves where it is, which the object's list write took off). The version goes one above the object's
 *   (`record.version + 1`), and an access push is scheduled so the object takes the workspace's access as Convex now
 *   holds it, at a version above its own.
 *
 * A change that names nothing Convex can hold answers `applied: false` with a reason and writes nothing:
 * `no_row` (no live row with that id in this workspace), `bad_grantee` (a user or group id that does not name a
 * real one here, an email that does not normalize, `accounts` outside the pinned workspace or at an edit role, a
 * giver that is no account id or a date that is no time),
 * `bad_actor` (an actor id that names no user), and `bad_record` (more grantees than a list may hold).
 *
 * Built with `internalMutationMirrored`: the write is not opened as an outbox entry, so the object is not told its own
 * change back. The one outbox entry this writes is the deliberate push above, and only for the version case.
 */

import { type Infer, v } from "convex/values";
import { normalizeEmail } from "@context/shared";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutationMirrored, flushRowChanges } from "./lib/rowWatch/mutations";
import type { WorkspaceChange } from "./lib/rowWatch/watch";
import { nodeByObjectId } from "./lib/nodes/objectIds";
import { MAX_GRANTEES, writeRowAccess, wantedOf, type GranteeInput, type Wanted } from "./lib/nodes/setAccess";
import { livePending, PENDING_MAX } from "./lib/nodes/pendingAccess";
import { liveNodeAt } from "./lib/nodes/paths";
import { removeUserGrantsIn } from "./lib/grants/removeUserGrants";
import { putAccessVersion, refreshSnapshot } from "./lib/nodes/accessBackfill";
import { recordAudit } from "./lib/audit";
import { stopTreeMirror, TREE_COPY_STOPPED } from "./lib/nodes/treeCopyStop";
import { personalNameFor } from "./lib/filesFns/access";
import { internal } from "../_generated/api";

export const accessGranteeValidator = v.object({
  kind: v.union(v.literal("user"), v.literal("group"), v.literal("email"), v.literal("members"), v.literal("accounts")),
  /** A user or group id as text; an email; or `members` / `accounts` for those kinds. */
  id: v.string(),
  role: v.union(v.literal("view"), v.literal("edit")),
  /** Who gave a `user` or `email` grant and when, as the object holds them. An older gateway sends neither. */
  grantedBy: v.optional(v.string()),
  grantedAt: v.optional(v.number()),
});

export const accessRecordValidator = v.object({
  rowId: v.string(),
  noteId: v.union(v.string(), v.null()),
  path: v.string(),
  kind: v.union(v.literal("file"), v.literal("folder")),
  /** `null` is inherit: the row takes no base of its own. */
  base: v.union(v.literal("private"), v.literal("team"), v.null()),
  grantees: v.array(accessGranteeValidator),
  /** Whether the object changed the base, and what it changed in the list, against what it held. */
  baseChanged: v.boolean(),
  listChanged: v.boolean(),
  added: v.array(accessGranteeValidator),
  removed: v.array(accessGranteeValidator),
  baseVersion: v.number(),
  version: v.number(),
  /** Whether the change may hide something (`accessWrite.js`): the object answered it without waiting for this. */
  narrowing: v.optional(v.boolean()),
  actorUserId: v.optional(v.string()),
  clientId: v.optional(v.string()),
  /**
   * Who changed a note's visibility through the app (`apps/mcp/src/live/noteVisibilityRoute.js`): the audit line, the
   * activity line and the search retier `setNoteVisibilityHandler` writes after its own row change.
   */
  audit: v.optional(
    v.object({
      actorUserId: v.string(),
      to: v.union(v.literal("private"), v.literal("team")),
      visibility: v.union(v.literal("private"), v.literal("team")),
      exception: v.boolean(),
    }),
  ),
});

export type MirrorAccessAnswer = { applied: true } | { applied: false; reason: string };

const answerValidator = v.union(v.object({ applied: v.literal(true) }), v.object({ applied: v.literal(false), reason: v.string() }));

const refused = (reason: string): MirrorAccessAnswer => ({ applied: false, reason });

export const access = internalMutationMirrored({
  args: { workspaceId: v.id("workspaces"), objectAt: v.number(), record: accessRecordValidator },
  returns: answerValidator,
  handler: async (ctx, args): Promise<MirrorAccessAnswer> => {
    // A stopped copy still takes the audit, activity line and retier below (`treeCopyStop.ts`).
    const answer = (await stopTreeMirror(ctx, args.workspaceId)) ? TREE_COPY_STOPPED : await applyAccess(ctx, args);
    // Written whether or not the rows applied: the object made the change either way, as `auditTreeChange` does for a tree move.
    if (args.record.audit !== undefined) await auditVisibility(ctx, args.workspaceId, args.record.path, args.record.audit);
    return answer;
  },
});

/** How many grants on one row the mirror reads back to compare with the object's record (`sameRow`). */
const KEPT_GRANTS_READ = 500;

async function applyAccess(
  ctx: MutationCtx,
  { workspaceId, objectAt, record }: { workspaceId: Id<"workspaces">; objectAt: number; record: Infer<typeof accessRecordValidator> },
): Promise<MirrorAccessAnswer> {
  const row = await liveRow(ctx, workspaceId, record.rowId);
  if (row === null) return refused("no_row");
  if (record.grantees.length > MAX_GRANTEES) return refused("bad_record");
  // Everything that can refuse is decided before the first write: a refused change writes nothing.
  const actorUserId = record.actorUserId === undefined ? undefined : ctx.db.normalizeId("users", record.actorUserId) ?? undefined;
  if (record.actorUserId !== undefined && actorUserId === undefined) return refused("bad_actor");
  const grants = await ctx.db
    .query("nodeAccess")
    .withIndex("by_node", (q) => q.eq("nodeId", row._id))
    .collect();
  // The object's change applied onto the row as Convex holds it now, not the object's whole list: a grant Convex
  // took or took back since the object last heard (a writer not on the object yet) stays as Convex has it, unless the
  // object changed that same grantee. With nothing missed this is the object's list exactly.
  let wanted: Awaited<ReturnType<typeof wantedOf>> = [];
  if (record.listChanged) {
    const merged = new Map<string, { kind: string; id: string; role: "view" | "edit" }>();
    for (const grant of grants) {
      if (grant.source === "share" || grant.source === "privacy.md") continue;
      const held = granteeOfGrant(grant);
      if (held !== null) merged.set(keyOf(held), held);
    }
    for (const grantee of record.removed) merged.delete(keyOf(grantee));
    for (const grantee of record.added) merged.set(keyOf(grantee), grantee);
    if (merged.size > MAX_GRANTEES) return refused("bad_record");
    const asked = granteesOf(ctx, [...merged.values()]);
    if (asked === null) return refused("bad_grantee");
    wanted = await wantedOf(ctx, workspaceId, asked);
    if (wanted === null) return refused("bad_grantee");
    // What the object changed keeps the giver and date the object holds; what it left alone keeps Convex's own.
    for (const grantee of record.added) {
      if (grantee.grantedAt === undefined || (grantee.kind !== "user" && grantee.kind !== "email")) continue;
      const by = grantee.grantedBy === undefined ? undefined : ctx.db.normalizeId("users", grantee.grantedBy);
      if (by === null || !Number.isFinite(grantee.grantedAt) || grantee.grantedAt <= 0) return refused("bad_grantee");
      const id = grantee.kind === "email" ? normalizeEmail(grantee.id) : grantee.id;
      for (const grant of wanted) {
        if (grant.kind === grantee.kind && grant.role === grantee.role && (grant.granteeUserId ?? grant.granteeEmail) === id) grant.given = { by, at: grantee.grantedAt };
      }
    }
  }

  const state = await ctx.db
    .query("nodeAccessState")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  // What Convex held before this write: the version the object's `baseVersion` is judged against.
  const heldVersion = state?.version ?? 0;
  await writeRowAccess(ctx, {
    workspaceId,
    path: row.path,
    row,
    state,
    base: record.baseChanged ? (record.base ?? undefined) : row.access?.base,
    grants,
    // A list the object changed replaces the owner's with the merge above; an unchanged one is kept as Convex has it.
    replaces: record.listChanged,
    wanted,
    actorUserId,
    actorClientId: record.clientId,
  });

  // The row as Convex now holds it against the object's record: a grant Convex leaves where it is (a share's named
  // reader, `writeRowAccess`) or one the merge kept is a row the object does not hold at that version.
  const after = await ctx.db.get(row._id);
  // Bounded: a row holds at most the object's list and its shares; one past that is counted as differing (a push).
  const kept = await ctx.db
    .query("nodeAccess")
    .withIndex("by_node", (q) => q.eq("nodeId", row._id))
    .take(KEPT_GRANTS_READ);
  const differs = kept.length >= KEPT_GRANTS_READ || !sameRow(after?.access?.base ?? null, kept, record);
  await settleVersion(ctx, workspaceId, heldVersion, record, differs);

  // The row takes the object's clock, as `objectRowsMirror.wrote` does for a note write: never backwards.
  const current = await ctx.db.get(row._id);
  const next = Math.max(current?.objectAt ?? 0, objectAt);
  if (current !== null && next !== current.objectAt) await ctx.db.patch(row._id, { objectAt: next });
  return { applied: true };
}

/**
 * What `setNoteVisibilityHandler` writes after a note's row change, for one the object made: the `visibility.note`
 * audit line, the search retier behind the change, and the activity line, named as `authorizeFileAccess` names an owner.
 */
async function auditVisibility(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  path: string,
  audit: NonNullable<Infer<typeof accessRecordValidator>["audit"]>,
): Promise<void> {
  const actorUserId = ctx.db.normalizeId("users", audit.actorUserId) ?? undefined;
  await recordAudit(ctx, {
    workspaceId,
    actorUserId,
    action: "visibility.note",
    paths: [path],
    details: { visibility: audit.visibility, exception: audit.exception },
  });
  await ctx.scheduler.runAfter(0, internal.functions.files.runFileOperation, {
    workspaceId,
    scope: "private",
    operation: { kind: "indexNotes", written: [], gone: [], retiered: [path] },
  });
  const actorName = actorUserId === undefined ? null : await personalNameFor(ctx, actorUserId);
  await ctx.scheduler.runAfter(0, internal.functions.files.runFileOperation, {
    workspaceId,
    scope: "private",
    actorName,
    operation: { kind: "visibilityLine", action: "visibility.note", path, to: audit.to, teamVisible: audit.visibility === "team" },
  });
}

export const pendingRecordValidator = v.object({
  path: v.string(),
  kind: v.union(v.literal("file"), v.literal("folder")),
  /** `null` is inherit: a waiting entry at the path is dropped. */
  base: v.union(v.literal("private"), v.literal("team"), v.null()),
  baseVersion: v.number(),
  version: v.number(),
  narrowing: v.optional(v.boolean()),
  actorUserId: v.optional(v.string()),
  clientId: v.optional(v.string()),
});

/**
 * A base the object kept for a path with no row yet (`accessWrite.js` `writePending`), kept here the same way
 * (`lib/nodes/setAccess.ts` `setPendingAccess`): Convex renders the private entry for its own readers, and gives the
 * row that access when it is born at the path (`applyPendingAccess`, which the object's `adopt` mirror reaches through
 * the row's insert). A row Convex already holds at the path takes the base as its own instead. Versions as `access`.
 */
export const pending = internalMutationMirrored({
  args: { workspaceId: v.id("workspaces"), objectAt: v.number(), record: pendingRecordValidator },
  returns: answerValidator,
  handler: async (ctx, { workspaceId, record }): Promise<MirrorAccessAnswer> => {
    const actorUserId = record.actorUserId === undefined ? undefined : ctx.db.normalizeId("users", record.actorUserId) ?? undefined;
    if (record.actorUserId !== undefined && actorUserId === undefined) return refused("bad_actor");
    if (await stopTreeMirror(ctx, workspaceId)) return TREE_COPY_STOPPED;
    const state = await ctx.db
      .query("nodeAccessState")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    const heldVersion = state?.version ?? 0;
    const row = await liveNodeAt(ctx.db, workspaceId, record.path);
    if (row !== null && row.kind === record.kind) {
      const grants = await ctx.db
        .query("nodeAccess")
        .withIndex("by_node", (q) => q.eq("nodeId", row._id))
        .collect();
      await writeRowAccess(ctx, {
        workspaceId,
        path: row.path,
        row,
        state,
        base: record.base ?? undefined,
        grants,
        replaces: false,
        wanted: [],
        actorUserId,
        actorClientId: record.clientId,
      });
    } else {
      const now = Date.now();
      const waiting = livePending(state?.pending, now).filter((entry) => entry.path !== record.path);
      if (record.base !== null && waiting.length >= PENDING_MAX) return refused("pending_full");
      const next = record.base === null ? waiting : [...waiting, { path: record.path, kind: record.kind, base: record.base, at: now }];
      if (state === null) await ctx.db.insert("nodeAccessState", { workspaceId, version: heldVersion, orphans: [], pending: next });
      else await ctx.db.patch(state._id, { pending: next });
    }
    await settleVersion(ctx, workspaceId, heldVersion, record);
    return { applied: true };
  },
});

/**
 * One account's own grants taken out of the workspace by the object (`accessDrop.js`), taken out here the same way
 * (`lib/grants/removeUserGrants.ts` `removeUserGrantsIn`: every `user` grant it holds here, audited once). Versions as
 * `access`. `bad_grantee` / `bad_actor` for an id that names no user.
 */
export const dropGrantee = internalMutationMirrored({
  args: {
    workspaceId: v.id("workspaces"),
    objectAt: v.number(),
    record: v.object({
      kind: v.literal("user"),
      id: v.string(),
      actorUserId: v.string(),
      baseVersion: v.number(),
      version: v.number(),
      dropped: v.optional(v.number()),
    }),
  },
  returns: answerValidator,
  handler: async (ctx, { workspaceId, record }): Promise<MirrorAccessAnswer> => {
    const userId = ctx.db.normalizeId("users", record.id);
    if (userId === null) return refused("bad_grantee");
    const actorUserId = ctx.db.normalizeId("users", record.actorUserId);
    if (actorUserId === null) return refused("bad_actor");
    if (await stopTreeMirror(ctx, workspaceId)) {
      // The rows stay as they were; the control plane's audit line for the take-away is still written, as
      // `removeUserGrantsIn` writes it, with the count the object dropped.
      await recordAudit(ctx, {
        workspaceId,
        actorUserId,
        action: "access.list",
        details: { removedCount: record.dropped ?? 0, removed: `user:${userId}`, copyStopped: true },
      });
      return TREE_COPY_STOPPED;
    }
    const state = await ctx.db
      .query("nodeAccessState")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    const heldVersion = state?.version ?? 0;
    await removeUserGrantsIn(ctx, { workspaceId, userId, actorUserId });
    await settleVersion(ctx, workspaceId, heldVersion, record);
    return { applied: true };
  },
});

/**
 * A move's narrowing the object made (`accessMove.js`): each moved row that would have widened takes the base the
 * object pinned, as `narrowRowsForMoves` pins it here, and the snapshot is rebuilt once. Versions as `access`. A row
 * this workspace does not hold live is skipped: the move that follows names it again.
 */
export const narrowBases = internalMutationMirrored({
  args: {
    workspaceId: v.id("workspaces"),
    objectAt: v.number(),
    record: v.object({
      rows: v.array(
        v.object({
          rowId: v.string(),
          base: v.union(v.literal("private"), v.literal("team")),
          /** Grantees a hidden carry copied from the folder it inherited from (`pinCarriedAccess`). */
          grantees: v.optional(v.array(accessGranteeValidator)),
        }),
      ),
      baseVersion: v.number(),
      version: v.number(),
    }),
  },
  returns: answerValidator,
  handler: async (ctx, { workspaceId, objectAt, record }): Promise<MirrorAccessAnswer> => {
    if (record.rows.length > 500) return refused("bad_record");
    if (await stopTreeMirror(ctx, workspaceId)) return TREE_COPY_STOPPED;
    // Resolve each copied list grantee by grantee. A grantee Convex cannot hold (deleted, or outside the pinned
    // workspace) is left out, never refusing the pin: the base `private` below must always land so a hidden carried
    // row is never left wider than the object's (the following tree move still applies). At most MAX_GRANTEES are
    // copied, Convex's own list cap.
    const copied = new Map<string, Wanted[]>();
    for (const pin of record.rows) {
      if (pin.grantees === undefined) continue;
      const wanted: Wanted[] = [];
      const seenKeys = new Set<string>();
      for (const grantee of pin.grantees) {
        if (wanted.length >= MAX_GRANTEES) break;
        const asked = granteesOf(ctx, [grantee]);
        if (asked === null || asked.length !== 1) continue;
        const one = await wantedOf(ctx, workspaceId, asked);
        if (one === null || one.length !== 1) continue;
        const grant = one[0]!;
        let given: { by?: Id<"users">; at: number } | undefined;
        if (grantee.grantedAt !== undefined && (grantee.kind === "user" || grantee.kind === "email")) {
          const by = grantee.grantedBy === undefined ? undefined : ctx.db.normalizeId("users", grantee.grantedBy);
          if (by !== null && Number.isFinite(grantee.grantedAt) && grantee.grantedAt > 0) given = { by, at: grantee.grantedAt };
        }
        if (given !== undefined) grant.given = given;
        const key = `${grant.kind}:${grant.granteeUserId ?? grant.granteeGroupId ?? grant.granteeEmail ?? ""}:${grant.role}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        wanted.push(grant);
      }
      copied.set(pin.rowId, wanted);
    }
    const state = await ctx.db
      .query("nodeAccessState")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    const heldVersion = state?.version ?? 0;
    let changed = false;
    for (const pin of record.rows) {
      const row = await liveRow(ctx, workspaceId, pin.rowId);
      if (row === null) continue;
      const next = Math.max(row.objectAt ?? 0, objectAt);
      const wanted = copied.get(pin.rowId);
      if (wanted === undefined) {
        if (row.access?.base === pin.base && next === row.objectAt) continue;
        await ctx.db.patch(row._id, { access: { ...(row.access ?? {}), base: pin.base }, objectAt: next });
        changed = true;
        continue;
      }
      // A carried row takes the deciding folder's list as its own, as the control plane's `narrowRowsForMoves` copies
      // it (`nodeAccess` rows), so readers on Convex keep the grants; a share grant stays as it is.
      const grants = await ctx.db
        .query("nodeAccess")
        .withIndex("by_node", (q) => q.eq("nodeId", row._id))
        .take(KEPT_GRANTS_READ);
      const held = grants.filter((grant) => grant.source !== "share");
      const wantedKeys = new Set(wanted.map((grant) => `${grant.kind}:${grant.granteeUserId ?? grant.granteeGroupId ?? grant.granteeEmail ?? ""}:${grant.role}`));
      const sameList =
        held.length === wanted.length &&
        held.every((grant) => wantedKeys.has(`${grant.granteeKind}:${grant.granteeUserId ?? grant.granteeGroupId ?? grant.granteeEmail ?? ""}:${grant.role}`));
      if (sameList && row.access?.base === pin.base && next === row.objectAt) continue;
      await ctx.db.patch(row._id, { access: { ...(row.access ?? {}), base: pin.base }, objectAt: next });
      if (!sameList) {
        for (const grant of held) await ctx.db.delete(grant._id);
        const now = Date.now();
        for (const grant of wanted) {
          const given = grant.given ?? { by: undefined, at: now };
          await ctx.db.insert("nodeAccess", {
            workspaceId,
            nodeId: row._id,
            granteeKind: grant.kind,
            granteeUserId: grant.granteeUserId,
            granteeGroupId: grant.granteeGroupId,
            granteeEmail: grant.granteeEmail,
            role: grant.role,
            grantedBy: given.by,
            at: given.at,
            source: "owner",
          });
        }
      }
      changed = true;
    }
    if (changed) await refreshSnapshot(ctx, workspaceId);
    await settleVersion(ctx, workspaceId, heldVersion, record);
    return { applied: true };
  },
});

/**
 * Convex's access version after a mirrored change: the object's when Convex had nothing the object did not see and the
 * row came out as the object's record, else one above it, with an access push so the object takes the access as Convex
 * now holds it. A row that differs at the object's own version would never be sent back: the object refuses a set at a
 * version it minted (`accessRows.js` `put`), and the two would judge that row differently until the next change.
 */
async function settleVersion(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  heldVersion: number,
  record: { baseVersion: number; version: number },
  rowDiffers = false,
): Promise<void> {
  const fresh = await ctx.db
    .query("nodeAccessState")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  if (fresh === null) return;
  const sawSame = heldVersion === record.baseVersion && !rowDiffers;
  const version = sawSame ? Math.max(heldVersion + 1, record.version) : Math.max(heldVersion + 1, record.version + 1);
  if (fresh.version !== version) await ctx.db.patch(fresh._id, { version });
  await putAccessVersion(ctx, workspaceId, version);
  if (!sawSame) {
    // Convex's own access change is not in the object: an access push sends the object the set as Convex now holds it.
    const push: WorkspaceChange = { nodeIds: new Set(), access: true, narrows: false, binding: false, born: new Set(), bornPaths: new Set(), goneObjectIds: new Set() };
    await flushRowChanges(ctx, new Map([[workspaceId, push]]), "objectAccessMirror");
  }
}

/** The live row the object calls `rowId` in this workspace, or `null`: a row of another workspace or a gone one is no row here. */
async function liveRow(ctx: MutationCtx, workspaceId: Id<"workspaces">, rowId: string): Promise<Doc<"nodes"> | null> {
  // By the object's id: a row Convex made by its `_id`, one the object made by `objectId` (`lib/nodes/objectIds.ts`).
  const row = await nodeByObjectId(ctx.db, workspaceId, rowId);
  return row === null || row.goneAt !== undefined ? null : row;
}

/**
 * The object's grantees as the grantee inputs `wantedOf` takes. A user or group id that does not normalize is `null`
 * (`bad_grantee`); an email is passed on for `wantedOf` to normalize.
 */
function granteesOf(ctx: MutationCtx, grantees: ReadonlyArray<{ kind: string; id: string; role: "view" | "edit" }>): GranteeInput[] | null {
  const out: GranteeInput[] = [];
  for (const grantee of grantees) {
    if (grantee.kind === "user") {
      const userId = ctx.db.normalizeId("users", grantee.id);
      if (userId === null) return null;
      out.push({ kind: "user", userId, role: grantee.role });
    } else if (grantee.kind === "group") {
      const groupId = ctx.db.normalizeId("workspaceGroups", grantee.id);
      if (groupId === null) return null;
      out.push({ kind: "group", groupId, role: grantee.role });
    } else if (grantee.kind === "email") {
      out.push({ kind: "email", email: grantee.id, role: grantee.role });
    } else {
      out.push({ kind: grantee.kind as "members" | "accounts", role: grantee.role });
    }
  }
  return out;
}

const keyOf = (grantee: { kind: string; id: string }) => `${grantee.kind}:${grantee.kind === "email" ? grantee.id.trim().toLowerCase() : grantee.id}`;

/** Whether Convex's row, its base and every grant on it (shares included, as the access set sends them), is the object's record. */
function sameRow(
  base: "private" | "team" | null,
  grants: readonly Doc<"nodeAccess">[],
  record: { base: "private" | "team" | null; grantees: ReadonlyArray<{ kind: string; id: string; role: "view" | "edit" }> },
): boolean {
  if (base !== record.base) return false;
  const held = new Set<string>();
  for (const grant of grants) {
    const grantee = granteeOfGrant(grant);
    if (grantee !== null) held.add(`${keyOf(grantee)}:${grantee.role}`);
  }
  const object = new Set(record.grantees.map((grantee) => `${keyOf(grantee)}:${grantee.role}`));
  return held.size === object.size && [...held].every((key) => object.has(key));
}

/** A Convex grant in the object's `{kind, id, role}` shape, or `null` for one with no grantee. */
function granteeOfGrant(grant: Doc<"nodeAccess">): { kind: string; id: string; role: "view" | "edit" } | null {
  if (grant.granteeKind === "user" && grant.granteeUserId !== undefined) return { kind: "user", id: grant.granteeUserId, role: grant.role };
  if (grant.granteeKind === "group" && grant.granteeGroupId !== undefined) return { kind: "group", id: grant.granteeGroupId, role: grant.role };
  if (grant.granteeKind === "email" && grant.granteeEmail !== undefined) return { kind: "email", id: grant.granteeEmail, role: grant.role };
  if (grant.granteeKind === "members" || grant.granteeKind === "accounts") return { kind: grant.granteeKind, id: grant.granteeKind, role: grant.role };
  return null;
}
