/**
 * Notes' facts from the workspace object, for the control plane's own readers (decided by the owner, 2026-11-02;
 * `docs/decisions/storage-and-credentials/facts-in-objects.md`): a List's or Board's front matter, the chaos score's
 * extras and the map's links. Where a workspace's notes live in its object, the object holds their text and reads
 * their facts from it the moment it is asked (`apps/mcp/src/workspaceStore/facts.js`), so these never lag a save.
 *
 * It is the only copy. Where the object does not answer (it fails, or has more changed notes than one ask reads) the
 * caller says so, and never fills in for it. The answers are unfiltered: each caller judges every path with `canSee`
 * itself.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { ChaosSource } from "../filesFns/chaosOps";
import type { PropSource } from "../filesFns/folderNotes";
import type { FileStore } from "../fileOps/store";
import type { MoveLinks, TreeJobs } from "../fileOps/treeChecks";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import { dayOf, isFactNote, PROPS_AT_PATHS } from "./facts";
import type { LinkTable } from "./linkTable";
import { servedKeys } from "./manifestStore";

type Ctx = ActionCtx;
export type FactRows = (request: {
  ask: "props" | "links" | "chaos" | "candidates" | "linking" | "neighborRows" | "jobs" | "moveLinks";
  path?: string;
  paths?: string[];
  sources?: string[];
  names?: string[];
  shared?: string[];
  folders?: string[];
}) => Promise<Record<string, unknown>>;

/** The object's unfiltered facts, or `null` where the workspace's notes do not live in its object. */
export async function objectFactRows(ctx: Ctx, workspaceId: Id<"workspaces">, options: { timeoutMs?: number } = {}): Promise<FactRows | null> {
  const home = await ctx.runQuery(internal.functions.workspaceObjectsRows.homeOf, { workspaceId }).catch(() => null);
  if (home !== "object") return null;
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "facts", ...options });
  if (client === null) return null;
  return async (request) => (await client.factRows(request)) as Record<string, unknown>;
}

/**
 * Every live file under these folders as the object holds them, with the key of its text, unjudged: for a reader that
 * decides by the path alone. Throws where the object does not answer, for its caller to try again.
 */
export async function objectFileKeys(ctx: Ctx, workspaceId: Id<"workspaces">, roots: readonly string[]): Promise<Map<string, string | null>> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "files" });
  const found = new Map<string, string | null>();
  for (const root of new Set(roots)) {
    for (let after: string | null = null; ; ) {
      const page = (await client?.rows.files({ root, after })) as { served?: boolean; behind?: boolean; rows?: { path: string; storageKey?: string | null }[]; cursor?: string | null } | undefined;
      if (page?.served !== true || page.behind === true || !Array.isArray(page.rows)) throw new Error("the workspace object did not answer its files");
      for (const row of page.rows) found.set(row.path, row.storageKey ?? null);
      after = page.cursor ?? null;
      if (after === null) break;
    }
  }
  return found;
}

/**
 * Which of `paths` the object holds a file at, and which a folder, unfiltered, for a write that needs a free name.
 * `writing`: the asker may have opened a mark there itself, and must not wait for its own. `null` without an answer.
 */
export async function objectNamesTaken(ctx: Ctx, workspaceId: Id<"workspaces">, paths: readonly string[]): Promise<{ files: string[]; folders: string[] } | null> {
  if (paths.length === 0) return { files: [], folders: [] };
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "names" });
  const answer = (await client?.rows.names({ paths: [...paths], canWrite: true, writing: true }).catch(() => null)) as { served?: boolean; files?: string[]; folders?: string[] } | null | undefined;
  if (answer?.served !== true || !Array.isArray(answer.files) || !Array.isArray(answer.folders)) return null;
  return { files: answer.files, folders: answer.folders };
}

export type NodeKind = "file" | "folder";

/** The path of the one live row of this kind holding `noteId`, `null` when none or two do. Throws where the object does not answer. */
export async function objectPathOf(ctx: Ctx, workspaceId: Id<"workspaces">, noteId: string, kind: NodeKind): Promise<string | null> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "share" });
  const answer = (await client?.shares.entry({ noteId, kind })) as { served?: boolean; path?: string | null } | undefined;
  if (answer?.served !== true) throw new Error("the workspace object did not answer where a note is");
  return typeof answer.path === "string" ? answer.path : null;
}

/** The live row at `path`: its kind and note id, or `null` when nothing is there. Throws where the object does not answer. */
export async function objectRowAt(ctx: Ctx, workspaceId: Id<"workspaces">, path: string): Promise<{ kind: NodeKind; noteId: string | null } | null> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "share" });
  const answer = (await client?.shares.list({ path })) as { served?: boolean; row?: { kind: NodeKind; noteId?: string | null } | null } | undefined;
  // A gateway from before the id was in the answer has not answered: its caller asks again later.
  if (answer?.served !== true || (answer.row && answer.row.noteId === undefined)) throw new Error("the workspace object did not answer what is at a path");
  return answer.row ? { kind: answer.row.kind, noteId: answer.row.noteId ?? null } : null;
}

/** Which folder does each built-in job, and the folders whose job is written on them, unfiltered. Throws where the object does not answer. */
export async function objectJobs(rows: FactRows | null): Promise<TreeJobs> {
  const answer = rows === null ? null : await rows({ ask: "jobs" });
  if (answer?.served !== true || answer.jobs === null || typeof answer.jobs !== "object" || !Array.isArray(answer.roots)) throw new Error("the workspace object did not answer its folder jobs");
  return { jobs: answer.jobs as TreeJobs["jobs"], roots: answer.roots as string[], claimed: Array.isArray(answer.claimed) ? (answer.claimed as TreeJobs["claimed"]) : [] };
}

/** Each note's props from the object. A path it does not answer is absent, and its List says it may have a gap. */
export function objectPropSource(rows: FactRows | null): PropSource {
  return {
    rows: async (paths) => {
      const found = new Map<string, { noteId?: string; version: string | null; encrypted: boolean; props: string | null }>();
      if (rows === null) return found;
      for (let at = 0; at < paths.length; at += PROPS_AT_PATHS) {
        const answer = await rows({ ask: "props", paths: paths.slice(at, at + PROPS_AT_PATHS) }).catch(() => null);
        if (answer?.served !== true || !Array.isArray(answer.props)) continue;
        for (const row of answer.props as Array<{ path: string; noteId?: string; version: string | null; sealed: boolean; props: string | null }>) {
          found.set(row.path, { ...(row.noteId ? { noteId: row.noteId } : {}), version: row.version, encrypted: row.sealed, props: row.props });
        }
      }
      return found;
    },
  };
}

/** The chaos score's extras from the object; its history stays the control plane's (`nodeChaosDays`). */
export function objectChaosSource(ctx: Pick<ActionCtx, "runQuery" | "runMutation">, workspaceId: Id<"workspaces">, rows: FactRows | null): ChaosSource {
  return {
    extras: async () => {
      const answer = rows === null ? null : await rows({ ask: "chaos" }).catch(() => null);
      if (answer?.served !== true || !Array.isArray(answer.extras)) return null;
      const extras = answer.extras as Array<{ path: string; lines: number | null; exempt: boolean; review: boolean }>;
      return new Map(extras.map(({ path, ...extra }) => [path, extra]));
    },
    weekAgo: async (audience) => {
      const history = await ctx.runQuery(internal.functions.nodeChaos.history, { workspaceId, daysAgo: 7, now: Date.now() });
      return history.then === null ? null : history.then[audience];
    },
    record: async (totals) => {
      await ctx.runMutation(internal.functions.nodeChaos.recordDay, { workspaceId, today: { day: dayOf(Date.now()), ...totals } });
    },
  };
}

/** The map's link table from the object: the served rows' notes, and every link the object holds. */
export async function objectLinkTable(rows: FactRows | null, served: FileStore): Promise<LinkTable | null> {
  if (rows === null) return null;
  const answer = await rows({ ask: "links" }).catch(() => null);
  if (answer?.served !== true || !Array.isArray(answer.links)) return null;
  const links = answer.links as string[][];
  return {
    unparsed: typeof answer.unparsed === "number" ? answer.unparsed : 0,
    read: async () => ({ paths: (await servedKeys(served)).filter(isFactNote), links }),
  };
}

/**
 * These notes' props as the object holds them now, read at their current text: `sealed` and `props` (`propsOf` as
 * JSON) by path, with the note's id. `null` where the object is not asked or does not answer; a path it does not hold is absent, and
 * the caller keeps what the control plane's row says for it.
 */
export async function objectPropsAt(rows: FactRows | null, paths: readonly string[]): Promise<Map<string, { noteId?: string; sealed: boolean; props: string | null }> | null> {
  if (rows === null) return null;
  const found = new Map<string, { noteId?: string; sealed: boolean; props: string | null }>();
  const wanted = [...new Set(paths)];
  try {
    for (let at = 0; at < wanted.length; at += PROPS_AT_PATHS) {
      const answer = await rows({ ask: "props", paths: wanted.slice(at, at + PROPS_AT_PATHS) });
      if (answer.served !== true || !Array.isArray(answer.props)) return null;
      for (const row of answer.props as Array<{ path: string; noteId?: string; sealed: boolean; props: string | null }>) {
        found.set(row.path, { ...(row.noteId ? { noteId: row.noteId } : {}), sealed: row.sealed === true, props: row.props ?? null });
      }
    }
  } catch {
    return null;
  }
  return found;
}

/**
 * A move's link candidates from the object, unfiltered: the notes pointing at what moved, and those whose links
 * cannot be trusted. `null` where the object is not asked or does not answer, and the move reads every note.
 */
export async function objectCandidates(
  rows: FactRows | null,
  sources: string[],
  names: string[],
): Promise<{ pointing: string[]; unparsed: string[] } | null> {
  if (rows === null) return null;
  const answer = await rows({ ask: "candidates", sources, names }).catch(() => null);
  if (answer?.served !== true) return null;
  const candidates = answer.candidates as { pointing: string[]; unparsed: string[] } | null;
  return candidates === null ? null : { pointing: candidates.pointing, unparsed: candidates.unparsed };
}

/**
 * Which of `paths` hold links of their own, from the object, unfiltered, with every note it cannot vouch for counted
 * as linking: all of them where the object is not asked or does not answer.
 */
export async function objectLinking(rows: FactRows | null, paths: readonly string[]): Promise<string[]> {
  if (rows === null) return [...paths];
  const answer = await rows({ ask: "linking", paths: [...paths] }).catch(() => null);
  if (answer?.served !== true || !Array.isArray(answer.linking)) return [...paths];
  return answer.linking.filter((path): path is string => typeof path === "string");
}

/**
 * All a move's link rewrite looks up, from the object (`apps/mcp/src/workspaceStore/moveLinks.js`), unfiltered. `null`
 * where the object is not asked, does not answer (one not yet deployed with this ask included) or cannot be sure.
 */
export async function objectMoveLinks(
  rows: FactRows | null,
  ask: { sources: string[]; names: string[]; shared: string[]; folders: string[] },
): Promise<MoveLinks | null> {
  if (rows === null) return null;
  const answer = await rows({ ask: "moveLinks", ...ask }).catch(() => null);
  const links = answer?.served === true ? (answer.links as Partial<MoveLinks> | null) : null;
  if (!links) return null;
  const { pointing, unparsed, shared, areas } = links;
  const lists = [pointing, unparsed, shared, areas];
  return lists.every((list) => Array.isArray(list) && list.every((path) => typeof path === "string")) ? (links as MoveLinks) : null;
}

/** A note's link rows as the object holds them now (unfiltered). */
export interface NeighborRows {
  present: boolean;
  current: boolean;
  links: Array<{ kind: "path" | "name"; target: string }>;
  byPath: string[];
  byName: string[];
}

/**
 * One note's neighbor rows from the object: its links, and the notes pointing at it by path and by bare name.
 * `null` where the object is not asked or does not answer.
 */
export async function objectNeighborRows(rows: FactRows | null, path: string): Promise<NeighborRows | null> {
  if (rows === null) return null;
  const answer = await rows({ ask: "neighborRows", path }).catch(() => null);
  if (answer?.served !== true || answer.rows === null || typeof answer.rows !== "object") return null;
  return answer.rows as NeighborRows;
}
