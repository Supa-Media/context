/**
 * Who may reach a workspace, put into its workspace object: members and invites (`workspace`), and in a personal
 * workspace its person's reach, "shared with me" and connections (`person`). The object decides from then on
 * (`docs/decisions/storage-and-credentials/workspace-objects.md`).
 *
 * `accessOntoObject` does it once, when a workspace is born (`workspaceObjectsMove.ts`). Later changes are pushed by
 * `accessObjectPush.ts`, with the same rows and the same doors.
 */

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { accessDoor, type AccessDoor, type AccessScope } from "./lib/accessObjects/door";
import { PERSON_TABLES, WORKSPACE_TABLES, type AccessTable } from "./lib/accessObjects/expected";

/** Rows per snapshot call: half the contract's `MAX_ROWS_PER_CALL`. */
const SNAPSHOT_CHUNK = 1000;
/**
 * Connections per snapshot call. The person object writes each one's refresh hashes (current and previous) into their
 * own index objects, one call after another, before it answers (`personServe.js` `indexConnections`): a person with
 * ~140 connections passed the door's 30-second call limit (`AbortError` on the copy, 2026-11-02), so they go 25 at a
 * time, at most 50 index writes a call.
 */
export const CONNECTIONS_CHUNK = 25;
const chunkOf = (table: AccessTable): number => (table === "connections" ? CONNECTIONS_CHUNK : SNAPSHOT_CHUNK);

/** One scope's expected rows. */
export interface Expected {
  tables: Partial<Record<AccessTable, unknown[]>>;
  /** Convex rows the contract cannot hold (a member with no personal workspace yet). */
  skipped: number;
  /** A person's: the workspaces they are in, whose rows may name an address of theirs (`lib/accessObjects/grantFacts.ts`). */
  naming?: Id<"workspaces">[];
}

const TABLES_OF: Record<AccessScope, readonly AccessTable[]> = { workspace: WORKSPACE_TABLES, person: PERSON_TABLES };

/** The scopes `workspaceId`'s object holds, and its person when it has one. `null` for a workspace that is gone. */
async function scopesOf(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<{ scopes: AccessScope[]; personId: Id<"users"> | null } | null> {
  const facts = await ctx.runQuery(internal.functions.accessObjectsRows.workspaceFacts, { workspaceId });
  if (facts === null) return null;
  return { scopes: facts.personId === null ? ["workspace"] : ["workspace", "person"], personId: facts.personId };
}

/** Everything one scope of `workspaceId`'s object should hold, read from Convex. */
export async function expectedFor(ctx: ActionCtx, workspaceId: Id<"workspaces">, scope: AccessScope, personId: Id<"users"> | null, now: number): Promise<Expected> {
  if (scope === "person") {
    if (personId === null) throw new Error("access copy: a person scope needs its person");
    const person = await ctx.runQuery(internal.functions.accessObjectsExpected.person, { userId: personId, now });
    return {
      tables: { reach: person.reach.rows, sharedToMe: person.sharedToMe.rows, connections: person.connections.rows },
      skipped: person.reach.skipped + person.sharedToMe.skipped + person.connections.skipped,
      naming: person.naming,
    };
  }
  const members: unknown[] = [];
  let skipped = 0;
  let cursor: string | null = null;
  for (let pages = 0; pages < 10_000; pages += 1) {
    const page: { rows: unknown[]; skipped: number; next: string | null } = await ctx.runQuery(internal.functions.accessObjectsExpected.membersPageOf, { workspaceId, cursor, now });
    members.push(...page.rows);
    skipped += page.skipped;
    if (page.next === null) break;
    cursor = page.next;
  }
  const invites = await ctx.runQuery(internal.functions.accessObjectsExpected.invites, { workspaceId, now });
  return { tables: { members, invites: invites.rows }, skipped: skipped + invites.skipped };
}

/**
 * Writes `rows` whole into one table: chunks under one epoch, the last marked, so rows Convex no longer has are dropped.
 * The objects take the epoch as a key (`members.js`: 1-64 of `[A-Za-z0-9_-]`; `personRows.js`: a string of 1-64), never a
 * number: a number is refused, which is what failed every scope of the first real copy.
 */
export async function writeTable(door: AccessDoor, table: AccessTable, rows: readonly unknown[], clock: number): Promise<void> {
  const epoch = String(Math.trunc(clock));
  if (rows.length === 0) {
    await door.table(table).snapshot({ epoch, rows: [], last: true, mode: "replace" });
    return;
  }
  const chunk = chunkOf(table);
  for (let start = 0; start < rows.length; start += chunk) {
    await door.table(table).snapshot({ epoch, rows: rows.slice(start, start + chunk), last: start + chunk >= rows.length, mode: "replace" });
  }
}

/** The door for one scope: `"unreachable"` without a gateway, `"notReady"` when the object does not offer the scope yet. */
export function doorFor(ctx: ActionCtx, workspaceId: Id<"workspaces">, scope: AccessScope, until?: number): AccessDoor | "unreachable" | "notReady" {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "accessObjects", until });
  if (client === null) return "unreachable";
  return accessDoor(client, scope) ?? "notReady";
}

/** Another run is at this workspace's access: waited for, where a failure is not. */
export class AccessBusy extends Error {}

/** How long a run waits for another push's lease, which lasts a moment, before it says busy. */
const BUSY_WAITS_MS = [20, 80, 300, 1000] as const;

/** The workspace's push lease, waited for briefly: a new workspace must not open seconds late over one push. */
async function claimed(ctx: ActionCtx, workspaceId: Id<"workspaces">, until?: number): Promise<boolean> {
  for (const wait of [...BUSY_WAITS_MS, null]) {
    if (await ctx.runMutation(internal.functions.accessObjectPush.claim, { workspaceId, now: Date.now() })) return true;
    if (wait === null || (until !== undefined && Date.now() + wait >= until)) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return false;
}

/** Copies of one scope a run takes before it leaves the rest to its next try. */
const COPIES_MAX = 5;

/**
 * Puts every scope the workspace's object does not decide yet into it. The run holds the push's lease throughout, so a
 * change made meanwhile (Convex records it once the scope is `dual`) waits in the outbox: it can neither land before an
 * older copy nor be dropped after the switch. The switch happens only in a transaction that finds no such change;
 * otherwise the scope is copied again. `only`: that scope and no other. `until`: for a
 * caller somebody waits on, when to give up.
 */
export async function accessOntoObject(ctx: ActionCtx, workspaceId: Id<"workspaces">, { only, until }: { only?: AccessScope; until?: number } = {}): Promise<void> {
  const found = await scopesOf(ctx, workspaceId);
  if (found === null) return;
  const undecided = async (): Promise<AccessScope[]> => {
    const left: AccessScope[] = [];
    for (const scope of found.scopes) {
      if (only !== undefined && scope !== only) continue;
      if ((await ctx.runQuery(internal.functions.accessObjectsRows.accessOf, { workspaceId, scope })) !== "object") left.push(scope);
    }
    return left;
  };
  if ((await undecided()).length === 0) return;
  if (!(await claimed(ctx, workspaceId, until))) throw new AccessBusy("access: a push is running");
  try {
    // Asked again under the lease: another run may have finished since, and an object that decides is never copied over.
    for (const scope of await undecided()) {
      await scopeOntoObject(ctx, workspaceId, scope, found.personId, until);
      // Their sessions carry their flags from the object too, from the first one on.
      if (scope === "person" && found.personId !== null) await ctx.scheduler.runAfter(0, internal.functions.flagObjects.pushPeople, { userIds: [found.personId] });
    }
  } finally {
    await ctx.runMutation(internal.functions.accessObjectPush.release, { workspaceId });
    // What waited meanwhile: the tables the objects do not decide are still sent.
    await ctx.scheduler.runAfter(0, internal.functions.accessObjectPush.drain, { workspaceId });
  }
}

async function scopeOntoObject(ctx: ActionCtx, workspaceId: Id<"workspaces">, scope: AccessScope, personId: Id<"users"> | null, until?: number): Promise<void> {
  const door = doorFor(ctx, workspaceId, scope, until);
  if (typeof door === "string") throw new Error(`access ${scope}: ${door}`);
  await ctx.runMutation(internal.functions.accessObjectsRows.recordAccess, { workspaceId, scope, home: "dual", now: Date.now() });
  for (let copy = 0; copy < COPIES_MAX; copy += 1) {
    // Read before the rows: whatever these entries name is in the copy.
    const { entries } = await ctx.runQuery(internal.functions.accessObjectPush.pending, { workspaceId });
    const now = Date.now();
    const expected = await expectedFor(ctx, workspaceId, scope, personId, now);
    // A listing that left somebody out may not become what decides: Convex goes on deciding until a whole one is read.
    if (expected.skipped > 0) throw new Error(`access ${scope}: incomplete`);
    for (const table of TABLES_OF[scope]) await writeTable(door, table, expected.tables[table] ?? [], now);
    await door.setHome("object", personId === null ? null : String(personId));
    if (await ctx.runMutation(internal.functions.accessObjectsRows.recordAccess, { workspaceId, scope, home: "object", now: Date.now(), copied: entries.map((entry) => entry.id) })) return;
  }
  throw new Error(`access ${scope}: still changing`);
}
