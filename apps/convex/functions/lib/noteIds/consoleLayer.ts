/**
 * The id layer's hooks for the console's own file operations
 * (`filesFns/fileOperationBarrier.ts`, `scaffold/step.ts`).
 *
 * The gateway wraps an MCP session's store with `withIdLayout`; the console
 * builds its store here, in
 * Convex, and hands these hooks to `storeForBinding` as its `idLayout`, so the
 * layer is the gateway's own module and a read or a save from the app follows
 * exactly the rules an AI client's does. The control plane is asked directly
 * rather than over HTTP: each hook is the same internal function the gateway's
 * routes call.
 *
 * The hooks carry the keyed rows' answers (`notesFor`), their record, adopt and
 * retire.
 */

import { narrowNote } from "../../../../mcp/src/controlPlane/noteIds.js";
import { READS_AS_CHAT } from "../../../../mcp/src/privacy/engine.js";
import { clearanceOf } from "../clearance";
import { audienceOfNames } from "../pinnedReaders";
import type { ConsoleWorkspaceRouting } from "../rowWatch/consoleRouting";
import { ObjectLacksCall } from "../rowWatch/objectDoor";
import { objectFirst } from "../rowWatch/objectFirst";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";

type Lookup = (paths: string[]) => Promise<{ keyed: boolean; notes: Record<string, unknown>; texHomes: Record<string, string> }>;

/** The hooks `storeForBinding` takes as `idLayout` (`apps/mcp/src/store/idLayout.js`). */
export type ConsoleIdLayoutHooks = {
  lookup: Lookup;
  lookupRead: Lookup;
  wrote: (record: { path: string; key: string; etag: string; keyed?: boolean; size?: number; at?: number }) => Promise<unknown>;
  adopt: (note: { path: string; noteId: string; key: string; etag: string; size?: number; at: number }) => Promise<unknown>;
  removed: (note: { path: string; key: string; at: number }) => Promise<unknown>;
};

type ReadRoute = {
  routing: Pick<ConsoleWorkspaceRouting, "home" | "lookupRows" | "indexKeys">;
  readiness: { notesHome?: "object" | "dual"; notesBehind?: true; notesBackfilledAt?: number };
  args: { scope: "private" | "team"; actorUserId?: Id<"users">; grantedNames?: string[]; operation: { kind: string; refreshOnMiss?: boolean } };
  moves: Promise<readonly unknown[]> | (() => Promise<readonly unknown[]>);
};

/** A user's note opens, after the job and website path lenses. The object's own reader
 * judges each path. A miss is final, including a private note and a revoked share.
 * The private projection uses a separate workspace-wide metadata call, never the viewer lookup.
 * Writes and other service operations use the original lookup to place creates and chat homes. */
function objectRead(route: ReadRoute | undefined, ordinary: Lookup, guarded: Lookup): Lookup {
  if (!route) return ordinary;
  const { args, routing, readiness, moves } = route;
  const { kind } = args.operation;
  const indexing = (kind === "projectIndex" || kind === "projectMeaning") && args.scope === "private" &&
    args.actorUserId === undefined && !args.grantedNames?.length;
  // A search that may rebuild a shared index on a miss cannot use a caller's filtered view.
  const viewing = args.actorUserId && (kind === "read" || kind === "readMany" ||
    (kind === "search" && args.operation.refreshOnMiss === false));
  if (!indexing && !viewing) return ordinary;
  const { lookupRows, indexKeys } = routing;
  if (routing.home !== "object" || !lookupRows || (indexing && !indexKeys) || readiness.notesHome !== "object" ||
      readiness.notesBehind || readiness.notesBackfilledAt === undefined) return guarded;
  const groups = [...clearanceOf(args.scope, args.grantedNames).names];
  if (groups.includes(READS_AS_CHAT)) return guarded;
  const audience = audienceOfNames(groups);
  const reader = { scope: args.scope, groups, audience, ...(audience === "member" ? { userId: args.actorUserId } : {}) };
  let oldGateway = false;
  let overlay: Promise<readonly unknown[]> | undefined;
  return async (paths) => {
    if (!paths.length) return { keyed: true, notes: {}, texHomes: {} };
    overlay ??= typeof moves === "function" ? moves() : moves;
    if (oldGateway || (await overlay).length) return guarded(paths);
    const busy = () => new Error("Workspace is updating. Try again shortly.");
    let answer: { served?: boolean; behind?: boolean; rows?: Record<string, unknown>[] } | null;
    try {
      const result = indexing && indexKeys ? await indexKeys(paths) : await lookupRows({ ...reader, paths });
      answer = result as typeof answer;
    } catch (error) {
      // Convex rolls out before the gateway. Only an unknown operation can
      // hand this window back, and the old copy must still be current.
      if (!indexing || !(error instanceof ObjectLacksCall)) throw error;
      oldGateway = true;
      return guarded(paths);
    }
    if (indexing && answer?.served !== true) throw busy();
    const rows = answer?.rows;
    if (answer?.behind || !Array.isArray(rows) || rows.length !== paths.length) throw busy();
    const notes = new Map<string, unknown>();
    for (const [i, path] of paths.entries()) {
      const row = rows[i];
      if (!row || row.path !== path) throw busy();
      if (row.found === false) continue;
      if (row.found !== true) throw busy();
      const entry = row.kind === "folder" ? { state: "folder" } :
        narrowNote({ state: "keyed", key: row.key, noteId: row.noteId, etag: row.etag, size: row.size });
      if (entry === null) throw busy();
      notes.set(path, entry);
    }
    return { keyed: true, notes: Object.fromEntries(notes), texHomes: {} };
  };
}

/**
 * The hooks for this workspace's store. Every workspace is keyed
 * (`notes-by-id.md`), so there is no store without them.
 */
export function consoleIdLayoutHooks(ctx: ActionCtx, workspaceId: Id<"workspaces">, route?: ReadRoute): ConsoleIdLayoutHooks {
  const lookup = async (paths: string[], requireCurrentCopy = false): ReturnType<Lookup> => {
    // All console stores use keyed rows. The capability probe never names a note.
    if (paths.length === 1 && paths[0] === ".context/keyed-probe") return { keyed: true, notes: {}, texHomes: {} };
    const noted = await ctx.runQuery(internal.functions.noteIdsKeyed.notesFor, { workspaceId, paths, ...(requireCurrentCopy ? { requireCurrentCopy } : {}) });
    return {
      keyed: noted.keyed,
      notes: Object.fromEntries(noted.notes.map((entry) => [entry.path, entry])),
      texHomes: Object.fromEntries(noted.texHomes.map(({ path, owner }) => [path, owner])),
    };
  };
  return {
    lookup: (paths) => lookup(paths),
    lookupRead: parallelReads(objectRead(route, lookup, (paths) => lookup(paths, true))),
    wrote: async (record) =>
      await ctx.runMutation(internal.functions.noteIdsKeyed.recordKeyed, {
        workspaceId,
        path: record.path,
        key: record.key,
        etag: record.etag,
        ...(record.size === undefined ? {} : { size: record.size }),
        at: record.at ?? Date.now(),
      }),
    adopt: async (note) =>
      await ctx.runMutation(internal.functions.noteIdsKeyed.adoptKeyed, {
        workspaceId,
        path: note.path,
        noteId: note.noteId,
        key: note.key,
        etag: note.etag,
        ...(note.size === undefined ? {} : { size: note.size }),
        at: note.at,
      }),
    removed: async (note) =>
      await objectFirst(ctx, workspaceId, () =>
        ctx.runMutation(internal.functions.noteIdsKeyed.removeKeyed, {
          workspaceId,
          path: note.path,
          key: note.key,
          at: note.at,
        }),
      ),
  };
}

/**
 * Parallel get/head calls on one store (e.g. a multi-note read) can ask the tree together.
 * Collect only until the next microtask. Detach before sending so even an in-flight
 * answer is never reused by a later read. Writes always use the direct lookup.
 */
function parallelReads(lookup: Lookup): Lookup {
  let pending: { paths: Set<string>; result: ReturnType<Lookup> } | undefined;
  return async (paths) => {
    if (paths.length !== 1) return await lookup(paths);
    const path = paths[0]!;
    if (!pending || pending.paths.size >= 32) {
      const group = new Set<string>();
      pending = {
        paths: group,
        result: Promise.resolve().then(() => {
          if (pending?.paths === group) pending = undefined;
          return lookup([...group]);
        }),
      };
    }
    const batch = pending;
    batch.paths.add(path);
    try {
      const { keyed, notes, texHomes } = await batch.result;
      return {
        keyed,
        notes: Object.hasOwn(notes, path) ? { [path]: notes[path] } : {},
        texHomes: Object.hasOwn(texHomes, path) ? { [path]: texHomes[path]! } : {},
      };
    } catch (error) {
      // A sibling path or a batch limit must not refuse another reader's note.
      if (batch.paths.size === 1) throw error;
      return await lookup(paths);
    }
  };
}
