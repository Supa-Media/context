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
 * operation.
 */

import { jobOfName } from "@context/shared/src/folderRoles.cjs";
import { narrowNote } from "../../../../mcp/src/controlPlane/noteIds.js";
import { READS_AS_CHAT } from "../../../../mcp/src/privacy/engine.js";
import { CHAT_HOMES_FOLDER } from "@context/shared";
import { clearanceOf } from "../clearance";
import { audienceOfNames } from "../pinnedReaders";
import type { ConsoleWorkspaceRouting } from "../rowWatch/consoleRouting";
import { objectCarry } from "../filesFns/jobLens";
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

type Row = { path?: unknown; found?: unknown; kind?: unknown; key?: unknown; noteId?: unknown; etag?: unknown; size?: unknown; absent?: unknown; texHome?: unknown };

/** The object's answer as one row for each path asked, or a refusal: nothing missing from it reads as "no note". */
function rowsFor(paths: string[], answer: unknown): Row[] {
  const { behind, rows, served } = (answer ?? {}) as { behind?: boolean; rows?: Row[]; served?: boolean };
  if (behind || served === false || !Array.isArray(rows) || rows.length !== paths.length) throw busy();
  for (const [at, path] of paths.entries()) if (rows[at]?.path !== path || typeof rows[at].found !== "boolean") throw busy();
  return rows;
}

function entryOfRow(row: Row): unknown {
  if (row.kind === "folder") return { state: "folder" };
  const entry = narrowNote({ state: "keyed", key: row.key, noteId: row.noteId, etag: row.etag, size: row.size });
  if (entry === null) throw busy();
  return entry;
}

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
  const workspaceKind = () =>
    (kind ??= ctx.runQuery(internal.functions.vaultPeople.workspaceKind, { workspaceId }).then((found) => {
      if (found === null) throw busy();
      return found;
    }));

  // A built-in folder's default name reaches the folder doing that job now (`filesFns/jobLens.ts`). Asked only where
  // nothing is at the path, and once for the store: a folder that has the name itself is the one meant.
  const asRows: NonNullable<Parameters<typeof objectCarry>[3]> = async () => async (request) => (await call("ws.facts.rows", request)) as Record<string, unknown>;
  const carriedTo = new Map<string, Promise<string>>();
  const carry = async (path: string): Promise<string> => {
    const slash = path.indexOf("/");
    const first = slash < 0 ? path : path.slice(0, slash);
    if (jobOfName(first) === null) return path;
    let real = carriedTo.get(first);
    if (real === undefined) {
      real = objectCarry(ctx, workspaceId, [first], asRows).then(([name]) => name ?? first);
      carriedTo.set(first, real);
      real.catch(() => carriedTo.delete(first));
    }
    return `${await real}${slash < 0 ? "" : path.slice(slash)}`;
  };
  /** Where the last lookup of a path found its place, which its write is then recorded at. */
  const placed = new Map<string, string>();

  type Wanted = { asked: string; path: string };
  /** The rows at `wanted`, unjudged, put in `notes` under the names asked. Answers the ones with nothing there. */
  const rowsInto = async (notes: Record<string, unknown>, wanted: Wanted[]): Promise<Wanted[]> => {
    if (wanted.length === 0) return [];
    const paths = wanted.map(({ path }) => path);
    const rows = rowsFor(paths, await call("ws.rows.indexKeys", { paths }));
    return wanted.filter(({ asked, path }, at) => {
      placed.set(asked, path);
      if (rows[at]!.found) notes[asked] = entryOfRow(rows[at]!);
      return !rows[at]!.found;
    });
  };
  /** The same paths where their folder's job is done now, without those that stay where they are. */
  const elsewhere = async (wanted: Wanted[]): Promise<Wanted[]> =>
    (await Promise.all(wanted.map(async ({ asked, path }) => ({ asked, path: await carry(path) })))).filter(({ path }, at) => path !== wanted[at]!.path);
  const asAsked = (paths: string[]): Wanted[] => paths.map((path) => ({ asked: path, path }));

  const lookup: Lookup = async (paths) => {
    const notes: Record<string, unknown> = {};
    const texHomes: Record<string, string> = {};
    // All console stores use keyed rows. The capability probe never names a note.
    if (paths.length === 0 || (paths.length === 1 && paths[0] === ".context/keyed-probe")) return { keyed: true, notes, texHomes };
    /** Where a new note at each of `wanted` is kept, in `texHomes`; answers the ones the object doesn't settle. */
    const placesInto = async (wanted: Wanted[]): Promise<Wanted[]> => {
      if (wanted.length === 0) return [];
      const at = wanted.map(({ path }) => path);
      const rows = rowsFor(at, await call("ws.rows.lookup", { paths: at, scope: "private", audience: "member", groups: [], workspaceKind: await workspaceKind() }));
      return wanted.filter(({ asked }, index) => {
        const row = rows[index]!;
        // Made since it was looked for.
        if (row.found) throw busy();
        if (typeof row.texHome === "string") texHomes[asked] = row.texHome;
        return row.absent !== true;
      });
    };
    const unsettled = await placesInto(await rowsInto(notes, asAsked(paths)));
    const moved = await elsewhere(unsettled);
    const carried = new Set(moved.map(({ asked }) => asked));
    const left = [...unsettled.filter(({ asked }) => !carried.has(asked)), ...(await placesInto(await rowsInto(notes, moved)))];
    // A chat's home the object can't name: nothing is placed on a guess. Only the pinned workspace keeps chats' homes,
    // so the same path anywhere else, and anything else left, is an ordinary new note.
    if (left.some(({ path }) => path.startsWith(`${CHAT_HOMES_FOLDER}/`)) && (await ctx.runQuery(internal.functions.nodesPrivacy.isPinnedWorkspace, { workspaceId }))) throw busy();
    return { keyed: true, notes, texHomes };
  };

  const viewer = viewerOf(args);
  const lookupRead: Lookup = async (paths) => {
    if (paths.length === 0) return { keyed: true, notes: {}, texHomes: {} };
    const notes: Record<string, unknown> = {};
    if (viewer === null) {
      await rowsInto(notes, await elsewhere(await rowsInto(notes, asAsked(paths))));
      return { keyed: true, notes, texHomes: {} };
    }
    const rows = rowsFor(paths, await call("ws.rows.lookup", { ...viewer, paths }));
    for (const [at, path] of paths.entries()) if (rows[at]!.found) notes[path] = entryOfRow(rows[at]!);
    return { keyed: true, notes, texHomes: {} };
  };

  const landing = args?.operation.kind === "contextMoveImport";
  return {
    lookup,
    lookupRead: parallelReads(lookupRead),
    wrote: async ({ path, key, etag, size, at }) => {
      const answer = (await call("ws.write.wrote", { path: placed.get(path) ?? path, key, etag, keyed: true, at: at ?? Date.now(), ...(size === undefined ? {} : { size }) })) as { ok?: boolean };
      return answer?.ok === true;
    },
    adopt: async (note) => {
      const path = placed.get(note.path) ?? note.path;
      const kindOf = await workspaceKind();
      const ask = async (fields: Record<string, unknown>) => {
        // What a note brought from another workspace, or a first layout, may not do is be wider than asked.
        const once = async () =>
          (await call("ws.write.adopt", { ...note, path, tier: note.tier ?? (landing || args === undefined ? "private" : "team"), workspaceKind: kindOf, ...(landing ? { noTwin: true } : {}), ...fields })) as { adopted?: boolean; reason?: string };
        // Asked again when no answer came: the object answers the same adoption twice the same way.
        return await once().catch(() =>
          once().catch((error) => {
            throw Object.assign(new Error(landing ? "The move could not be confirmed. Check the other workspace before you try again." : "The save could not be confirmed. Check the note before you try again."), { mayHaveLanded: true, cause: error });
          }),
        );
      };
      let answer = await ask(args === undefined ? { firstLayout: true } : {});
      // No folder does this name's job: an ordinary new folder.
      if (answer?.reason === "job_folder" && (await carry(path)) === path) answer = await ask({ firstLayout: true });
      if (answer?.adopted === true) return { adopted: true, taken: null };
      if (answer?.reason === "taken") {
        const notes: Record<string, unknown> = {};
        if (!landing) await rowsInto(notes, [{ asked: note.path, path }]);
        return { adopted: false, taken: notes[note.path] ?? null };
      }
      console.warn(JSON.stringify({ event: "console_adopt_refused", workspaceId, operation: args?.operation.kind ?? "scaffold", reason: answer?.reason ?? null }));
      throw busy();
    },
    // Notes are erased by the object itself (`ws.write.erase`), never one at a time by the console.
    removed: async () => {
      throw new Error("removing a note's row is not supported here");
    },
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
