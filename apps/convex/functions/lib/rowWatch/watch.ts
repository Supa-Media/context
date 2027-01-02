/**
 * The writes a mutation makes that a workspace's object has to hear of, noticed where they happen.
 *
 * Two kinds. A write to what a storage binding is made of (`BINDING_TABLES`) clears the sealed copy the workspace's
 * object keeps (`../../workspaceObjectBinding.ts`). A write to who may reach what (`../accessHandOff/record.ts`) is
 * sent on by `../accessHandOff/flush.ts`. No writer is trusted to remember either: every mutation's database is
 * wrapped (`./mutations.ts`), and a write that rolls back takes its record with it.
 *
 * Names, folders and who may open them are the object's own. Nothing here sends it any: Convex's `nodes`,
 * `nodeAccess` and `nodeAccessState` rows stopped on 2026-12-26 and are read by nothing that answers a person.
 *
 * A CI test (`__tests__/rowWatchGuard.test.ts`) refuses any file that builds a mutation from `_generated/server`
 * directly, so a new writer cannot step around this.
 */

import type { GenericId } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { ACCESS_TABLES, mayMatter, type AccessSource, type AccessWrite } from "../accessHandOff/record";

/**
 * The tables a workspace's storage binding is made of: the bucket and its credential, managed encryption, the data keys and their rotations, where
 * the notes live, and what the answer carries beside them (`../../bindingSiblings.ts`): the plan, for its note cap, and
 * the owner's switch for search by meaning. A write to one clears the binding the workspace's object keeps (`apps/mcp/src/workspaceStore/
 * bindingRows.js`), so a request never opens a store from a binding older than the change.
 */
export const BINDING_TABLES = ["storageBindings", "managedEncryptionWorkspaces", "workspaceObjectHomes", "workspaceDataKeys", "workspaceKeyRotations", "workspacePlans", "meaningIndexes"] as const;
type BindingTable = (typeof BINDING_TABLES)[number];
/** Fields of these rows that no request's store is built from (the automatic move's lease and last word among them, and the count of notes). */
const BINDING_QUIET = new Set(["treeCopyStoppedAt", "scaffoldQueuedAt", "layoutHealAt", "leftBehind", "moveLeaseUntil", "moveTriedAt", "moveNote", "bindingClearDue", "noteCount", "noteCountedAt", "noteCountTruncated"]);

/**
 * A person's chosen zone. The binding answer carries it as the owner's zone of every workspace they made
 * (`../gatewayRoutes/credentials.ts`, `ownerTimeZone`), and the object keeps it in its sealed copy, so a write to it is
 * a binding change for each of those workspaces: the copy is cleared, and no request reads the old zone from it.
 */
export const OWNER_ZONE_TABLE = "accountTimeZones" as const;

export type RowWatch = {
  db: MutationCtx["db"];
  /** The workspaces whose storage binding may have changed. */
  bindings: Set<Id<"workspaces">>;
  /** Writes to who may reach what (`../accessHandOff/record.ts`), for `../accessHandOff/flush.ts`. */
  accessWrites: AccessWrite[];
};

/**
 * The access tables a write is noticed in. Not `nodeAccess`: a list changes in the workspace's object, which says so
 * (`../../objectAccessMirror.ts`), and the old rows here are only ever deleted.
 */
const WATCHED = ACCESS_TABLES.filter((table) => table !== "nodeAccess");

function accessTableOf(db: MutationCtx["db"], id: string): AccessSource | null {
  for (const table of WATCHED) {
    if (db.normalizeId(table, id) !== null) return table;
  }
  return null;
}

type Doc = Record<string, unknown> & { workspaceId?: Id<"workspaces"> };

function bindingTableOf(db: MutationCtx["db"], id: string): BindingTable | null {
  for (const table of BINDING_TABLES) {
    if (db.normalizeId(table, id) !== null) return table;
  }
  return null;
}

/** Record a write to a binding table; `fields` as `record` takes them. */
function recordBinding(bindings: Set<Id<"workspaces">>, doc: Doc | null, fields: string[] | null): void {
  const workspaceId = doc?.workspaceId;
  if (typeof workspaceId !== "string") return;
  if (fields !== null && fields.every((field) => BINDING_QUIET.has(field))) return;
  bindings.add(workspaceId);
}

/** Record a write to a person's zone (`OWNER_ZONE_TABLE`) as a binding change for every workspace they made. */
async function recordOwnerZone(db: MutationCtx["db"], bindings: Set<Id<"workspaces">>, doc: Doc | null): Promise<void> {
  const userId = doc?.userId;
  if (typeof userId !== "string") return;
  const made = await db
    .query("workspaces")
    .withIndex("by_created_by", (q) => q.eq("createdBy", userId as Id<"users">))
    .collect();
  for (const workspace of made) bindings.add(workspace._id);
}

/**
 * The mutation's database, with every write to a watched table recorded. Reads, `system`, and writes
 * to any other table pass straight through.
 */
export function watchDb(db: MutationCtx["db"]): RowWatch {
  const bindings = new Set<Id<"workspaces">>();
  const accessWrites: AccessWrite[] = [];
  const watched = Object.create(db) as MutationCtx["db"];
  const noteAccess = (table: AccessSource, id: string, doc: unknown, op: AccessWrite["op"]) => {
    if (doc !== null && typeof doc === "object") accessWrites.push({ table, id, op, doc: doc as Record<string, unknown> });
  };
  // Before and after: a patch that moves a row to another person or workspace changes both.
  const accessBefore = async (id: string, fields: string[] | null) => {
    const table = accessTableOf(db, id);
    if (table === null || !mayMatter(table, fields)) return null;
    noteAccess(table, id, await db.get(id as GenericId<AccessSource>), "before");
    return table;
  };

  // Both of Convex's call shapes: `(table, id, value)` and `(id, value)`.
  const split = (args: unknown[]): { id: string; rest: unknown[] } =>
    args.length >= 3 || (args.length === 2 && typeof args[1] === "string")
      ? { id: args[1] as string, rest: args.slice(2) }
      : { id: args[0] as string, rest: args.slice(1) };

  // A person's zone row as it stands, or `undefined` for an id of any other table. Before and after: a write that
  // moves a row to another person changes both people's workspaces.
  const ownerZoneRow = async (id: string): Promise<Doc | null | undefined> =>
    db.normalizeId(OWNER_ZONE_TABLE, id) === null ? undefined : ((await db.get(id as GenericId<typeof OWNER_ZONE_TABLE>)) as Doc | null);
  const recordOwnerZoneBoth = async (before: Doc | null, id: string): Promise<void> => {
    await recordOwnerZone(db, bindings, before);
    await recordOwnerZone(db, bindings, (await ownerZoneRow(id)) ?? null);
  };

  Object.assign(watched, {
    async insert(table: string, value: Doc) {
      const id = await (db.insert as (table: string, value: unknown) => Promise<GenericId<string>>)(table, value);
      if ((BINDING_TABLES as readonly string[]).includes(table)) recordBinding(bindings, value, null);
      if (table === OWNER_ZONE_TABLE) await recordOwnerZone(db, bindings, value);
      if ((WATCHED as readonly string[]).includes(table)) noteAccess(table as AccessSource, String(id), value, "insert");
      return id;
    },
    async patch(...args: unknown[]) {
      const { id, rest } = split(args);
      const value = rest[0];
      const fields = value !== null && typeof value === "object" ? Object.keys(value) : null;
      const access = await accessBefore(id, fields);
      const zoneBefore = await ownerZoneRow(id);
      await (db.patch as (...a: unknown[]) => Promise<void>)(...args);
      if (access !== null) noteAccess(access, id, await db.get(id as GenericId<AccessSource>), "after");
      if (bindingTableOf(db, id) !== null) recordBinding(bindings, (await db.get(id as GenericId<BindingTable>)) as Doc | null, fields);
      if (zoneBefore !== undefined) await recordOwnerZoneBoth(zoneBefore, id);
    },
    async replace(...args: unknown[]) {
      const { id } = split(args);
      const access = await accessBefore(id, null);
      const bindingBefore = bindingTableOf(db, id) === null ? null : ((await db.get(id as GenericId<BindingTable>)) as Doc | null);
      const zoneBefore = await ownerZoneRow(id);
      await (db.replace as (...a: unknown[]) => Promise<void>)(...args);
      if (zoneBefore !== undefined) await recordOwnerZoneBoth(zoneBefore, id);
      if (access !== null) noteAccess(access, id, await db.get(id as GenericId<AccessSource>), "after");
      // Before and after: a replace that moves a binding to another workspace changes both.
      if (bindingBefore !== null) {
        recordBinding(bindings, bindingBefore, null);
        recordBinding(bindings, (await db.get(id as GenericId<BindingTable>)) as Doc | null, null);
      }
    },
    async delete(...args: unknown[]) {
      const { id } = split(args);
      // Read before it goes: the workspace is on the row.
      const bindingBefore = bindingTableOf(db, id) === null ? null : ((await db.get(id as GenericId<BindingTable>)) as Doc | null);
      await accessBefore(id, null);
      const zoneBefore = await ownerZoneRow(id);
      await (db.delete as (...a: unknown[]) => Promise<void>)(...args);
      if (zoneBefore !== undefined) await recordOwnerZone(db, bindings, zoneBefore);
      if (bindingBefore !== null) recordBinding(bindings, bindingBefore, null);
    },
    // `db.table(name)`'s writers go through the same four, so its shape is no way around them.
    table(name: string) {
      const inner = (db as unknown as { table: (name: string) => object }).table(name);
      const self = watched as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
      return Object.assign(Object.create(inner), {
        insert: (value: unknown) => self.insert(name, value),
        patch: (id: string, value: unknown) => self.patch(name, id, value),
        replace: (id: string, value: unknown) => self.replace(name, id, value),
        delete: (id: string) => self.delete(name, id),
      });
    },
  });
  return { db: watched, bindings, accessWrites };
}
