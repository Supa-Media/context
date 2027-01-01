/**
 * The id layer's hooks for the console's own file operations
 * (`filesFns/fileOperationBarrier.ts`, `scaffold/step.ts`).
 *
 * The gateway wraps an MCP session's store with `withIdLayout`; the console
 * builds its store here, in Convex, and hands these hooks to `storeForBinding`
 * as its `idLayout`, so a read or a save from the app follows exactly the
 * rules an AI client's does.
 *
 * Every question is the workspace object's to answer: where a note is, where a
 * new one is kept, its row and its version. Convex's own rows stopped on
 * 2026-12-26 and are never asked, and an object that can't answer refuses the
 * operation. What each answer means is `apps/mcp/src/store/objectIdHooks.js`, which the gateway and mail share.
 */

import { READS_AS_CHAT } from "../../../../mcp/src/privacy/engine.js";
import { objectIdHooks, UNCONFIRMED } from "../../../../mcp/src/store/objectIdHooks.js";
import { clearanceOf } from "../clearance";
import { audienceOfNames } from "../pinnedReaders";
import type { ConsoleWorkspaceRouting } from "../rowWatch/consoleRouting";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";

type Lookup = (paths: string[]) => Promise<{ keyed: boolean; notes: Record<string, unknown>; texHomes: Record<string, string> }>;

/** The hooks `storeForBinding` takes as `idLayout` (`apps/mcp/src/store/idLayout.js`). */
export type ConsoleIdLayoutHooks = {
  lookup: Lookup;
  lookupRead: Lookup;
  wrote: (record: { path: string; key: string; etag: string; keyed?: boolean; size?: number; at?: number }) => Promise<unknown>;
  adopt: (note: { path: string; noteId: string; key: string; etag: string; size?: number; at: number; tier?: string }) => Promise<{ adopted: boolean; taken?: unknown }>;
  removed: (note: { path: string; key: string; at: number }) => Promise<unknown>;
};

/** The call to the workspace's object, and the operation the store is for; without one, a new workspace's first layout. */
export type ConsoleLayerRoute = {
  routing: Pick<ConsoleWorkspaceRouting, "call">;
  args?: { scope: "private" | "team"; actorUserId?: Id<"users">; grantedNames?: string[]; operation: { kind: string } };
};

/**
 * The operations that open a note for somebody, after the job and website path lenses: the object judges each path for
 * that person, and a miss is final, a private note and a revoked share included. Every other operation, and a read
 * nobody signed in asked for (a website's scan, a share, a routine), asks for the rows unjudged: the rules the store
 * holds judge them afterwards, and a write must find the note whoever may see it.
 */
const VIEWS = new Set(["read", "readMany", "pluginRename", "pluginDelete", "removeNewFolder"]);

const busy = () => new Error("Workspace is updating. Try again shortly.");

/** The reader an operation opens notes for, as the object judges one, or `null` where its rows are asked unjudged. */
function viewerOf(args: ConsoleLayerRoute["args"]): Record<string, unknown> | null {
  if (args?.actorUserId === undefined || !VIEWS.has(args.operation.kind)) return null;
  const groups = [...clearanceOf(args.scope, args.grantedNames).names];
  // A chat is judged by its own names, which the object isn't given here: the store's rules judge it.
  if (groups.includes(READS_AS_CHAT)) return null;
  const audience = audienceOfNames(groups);
  return { scope: args.scope, groups, audience, ...(audience === "member" ? { userId: args.actorUserId } : {}) };
}

/** The hooks for this workspace's store. Every workspace is keyed (`notes-by-id.md`), so there is no store without them. */
export function consoleIdLayoutHooks(ctx: ActionCtx, workspaceId: Id<"workspaces">, { routing, args }: ConsoleLayerRoute): ConsoleIdLayoutHooks {
  const call = async (op: string, fields: Record<string, unknown>): Promise<unknown> => {
    if (routing.call === undefined) throw busy();
    return await routing.call(op, fields);
  };
  let kind: Promise<"personal" | "shared"> | undefined;
  const landing = args?.operation.kind === "contextMoveImport";
  const hooks = objectIdHooks(
    {
      indexKeys: (fields) => call("ws.rows.indexKeys", fields),
      lookup: (fields) => call("ws.rows.lookup", fields),
      jobs: () => call("ws.facts.rows", { ask: "jobs" }),
      wrote: (record) => call("ws.write.wrote", record),
      adopt: (note) => call("ws.write.adopt", note),
    },
    {
      busy: (why) =>
        why !== UNCONFIRMED ? busy() : new Error(landing ? "The move could not be confirmed. Check the other workspace before you try again." : "The save could not be confirmed. Check the note before you try again."),
      kind: () =>
        (kind ??= ctx.runQuery(internal.functions.vaultPeople.workspaceKind, { workspaceId }).then((found) => {
          if (found === null) throw busy();
          return found;
        })),
      keepsChatHomes: () => ctx.runQuery(internal.functions.nodesPrivacy.isPinnedWorkspace, { workspaceId }),
      // What a note brought from another workspace, or a first layout, may not do is be wider than asked.
      defaults: args === undefined ? { tier: "private", firstLayout: true } : { tier: landing ? "private" : "team" },
      landing,
      refused: (reason) => console.warn(JSON.stringify({ event: "console_adopt_refused", workspaceId, operation: args?.operation.kind ?? "scaffold", reason })),
    },
  );

  const viewer = viewerOf(args);
  const lookupRead: Lookup = async (paths) => {
    if (viewer === null || paths.length === 0) return await hooks.lookupRead(paths);
    return { keyed: true, notes: hooks.entriesIn(paths, await call("ws.rows.lookup", { ...viewer, paths })), texHomes: {} };
  };
  return { ...hooks, lookupRead: parallelReads(lookupRead) };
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
