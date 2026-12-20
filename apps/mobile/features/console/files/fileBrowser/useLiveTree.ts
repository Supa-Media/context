/**
 * The folders on screen, kept live from Convex (phase 2 of the tree's move
 * into Convex, `docs/decisions/app-and-console/convex-tree.md`).
 *
 * The root, every expanded folder and the folder being viewed are subscribed
 * to `nodesListing.listFolder`. When anybody changes one of them (a
 * colleague, an agent, another tab of this person's), Convex sends the new
 * listing and it lands here as the server's answer for that folder, with no
 * walk of the bucket and no "something changed" hint to chase.
 *
 * `null` from the server means the tree does not serve the workspace, and then
 * nothing here does anything: the root load says the file list cannot be read
 * just now, and never lists the bucket instead.
 *
 * A refusal (membership taken away) clears the folder, for the reason
 * `refresh` gives: a listing kept after a refusal shows what was withheld.
 *
 * **From the workspace's object once it serves the tree** (decided by the
 * owner, 2026-11-01): the same folders are watched over one socket to the
 * object (`objectTree.ts`), which sends each listing at this person's
 * clearance and again when it changes. While the object does not serve this
 * workspace (not switched yet, switched back, or unreachable) the Convex
 * queries above answer as before; the first listing from the object turns
 * them off, and the object saying it does not serve turns them back on.
 * The Convex queries wait for the socket's first word, at most
 * `OBJECT_GRACE_MS`: a workspace the object serves never subscribes to Convex
 * at all, since each subscription re-runs on every write to the tree (the
 * overage cut's 1c, `nodesListing.listFolder` was 9.2 GB of Convex I/O in the
 * Nov 12 cycle).
 * Whether the object serves is also written to `objectServes`, which the file
 * actions read when they run.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { EMPTY_QUERY_SPEC } from "../../querySpec";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { gatewayOriginFrom } from "../../../meetings/gateway";
import { MCP_ENDPOINT } from "../../placeholderData";
import { openObjectTree, type ObjectTree } from "./objectTree";
import { setObjectServes } from "./objectServes";
import { opensAsDocument, parentPath } from "../paths";
import type { FolderListing } from "../types";
import type { Listings } from "./types";

/** Folders subscribed at once: a bound on sockets' work, far above what a tree shows. */
export const LIVE_FOLDERS = 40;

/**
 * Which folders to keep live: the root, the folder being viewed (or the folder
 * of the note being viewed), then expanded folders shallowest first, up to
 * `LIVE_FOLDERS`. Sorted, so the same set is the same spec.
 */
export function liveFolders(expanded: ReadonlySet<string>, selected: string | null, selectedIsFolder: boolean): string[] {
  const picked = new Set<string>([""]);
  if (selected !== null) picked.add(selectedIsFolder ? selected : parentPath(selected));
  const byDepth = [...expanded].sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : 1));
  for (const folder of byDepth) {
    if (picked.size >= LIVE_FOLDERS) break;
    picked.add(folder);
  }
  return [...picked].sort();
}

/** How long the Convex queries wait for the object's socket to say whether it serves, before answering anyway. */
export const OBJECT_GRACE_MS = 3000;

/**
 * Whether the Convex queries watch the tree: only once it is known the object does not serve it (it said so, its
 * socket closed, there is no gateway to ask), or the socket stayed silent past `OBJECT_GRACE_MS`.
 */
export function convexWatches(state: {
  workspaceId: string | null;
  offline: boolean;
  servedBy: string | null;
  notServedBy: string | null;
  waitedFor: string | null;
  hasGateway: boolean;
}): boolean {
  const { workspaceId, offline, servedBy, notServedBy, waitedFor, hasGateway } = state;
  if (workspaceId === null || offline) return false;
  if (servedBy === workspaceId) return false;
  return !hasGateway || notServedBy === workspaceId || waitedFor === workspaceId;
}

interface LiveTreeDeps {
  workspaceId: Id<"workspaces"> | null;
  expanded: ReadonlySet<string>;
  selectedPath: string | null;
  listings: Listings;
  /** Lay one server answer over the listings, as `refresh` does (`null` with `refused` clears it). */
  commitLive: (folder: string, page: FolderListing | null, refused: boolean) => void;
  /**
   * Files a folder's live listing held and no longer holds: moved, renamed or
   * deleted, by anybody. The open note uses it to follow a move made elsewhere.
   */
  onVanished?: (paths: string[]) => void;
  offline: boolean;
}

/** The files one answer lists, for telling which of them a later answer dropped. */
export function vanishedFiles(before: ReadonlySet<string> | undefined, page: FolderListing): string[] {
  if (before === undefined) return [];
  const now = new Set(page.entries.filter((entry) => entry.kind === "file").map((entry) => entry.path));
  return [...before].filter((path) => !now.has(path));
}

export function useLiveTree(deps: LiveTreeDeps): void {
  const { workspaceId, expanded, selectedPath, listings, commitLive, onVanished, offline } = deps;
  const selectedIsFolder = selectedPath !== null && (listings[selectedPath] !== undefined || !opensAsDocument(selectedPath));
  const key = useMemo(
    () => liveFolders(expanded, selectedPath, selectedIsFolder).join("\n"),
    [expanded, selectedPath, selectedIsFolder],
  );

  // Whether the workspace's object serves this tree now (`servedBy`), said it does not (`notServedBy`), or kept quiet
  // past the grace (`waitedFor`). Convex answers only in the last two cases.
  const [servedBy, setServedBy] = useState<string | null>(null);
  const [notServedBy, setNotServedBy] = useState<string | null>(null);
  const [waitedFor, setWaitedFor] = useState<string | null>(null);
  const gatewayOrigin = gatewayOriginFrom(MCP_ENDPOINT);
  const watchConvex = convexWatches({ workspaceId, offline, servedBy, notServedBy, waitedFor, hasGateway: gatewayOrigin !== null });
  useEffect(() => {
    if (workspaceId === null || offline) return;
    const timer = setTimeout(() => setWaitedFor(workspaceId), OBJECT_GRACE_MS);
    return () => clearTimeout(timer);
  }, [workspaceId, offline]);

  const spec = useMemo(() => {
    if (workspaceId === null || !watchConvex) return EMPTY_QUERY_SPEC;
    const queries: Record<string, { query: typeof api.functions.nodesListing.listFolder; args: { workspaceId: Id<"workspaces">; path: string } }> = {};
    for (const path of key.split("\n")) {
      queries[`f:${path}`] = { query: api.functions.nodesListing.listFolder, args: { workspaceId, path } };
    }
    return queries;
  }, [workspaceId, watchConvex, key]);
  const results = useQueries(spec) as Record<string, FolderListing | null | undefined | Error>;

  // What was last laid down per folder, so an unchanged answer redraws nothing.
  const applied = useRef<{ workspaceId: string | null; pages: Map<string, string>; files: Map<string, Set<string>> }>({
    workspaceId: null,
    pages: new Map(),
    files: new Map(),
  });
  if (applied.current.workspaceId !== workspaceId) applied.current = { workspaceId, pages: new Map(), files: new Map() };

  /** Lay one server answer down, unless it is the one already laid; the files it dropped are returned. */
  const apply = useCallback(
    (folder: string, result: FolderListing | Error): string[] => {
      if (result instanceof Error) {
        if (applied.current.pages.get(folder) === "refused") return [];
        applied.current.pages.set(folder, "refused");
        applied.current.files.delete(folder);
        commitLive(folder, null, true);
        return [];
      }
      const page = withoutKind(result);
      const seen = JSON.stringify(page);
      if (applied.current.pages.get(folder) === seen) return [];
      applied.current.pages.set(folder, seen);
      const vanished = vanishedFiles(applied.current.files.get(folder), page);
      applied.current.files.set(folder, new Set(page.entries.filter((entry) => entry.kind === "file").map((entry) => entry.path)));
      commitLive(folder, page, false);
      return vanished;
    },
    [commitLive],
  );

  useEffect(() => {
    const vanished: string[] = [];
    for (const [name, result] of Object.entries(results)) {
      if (!name.startsWith("f:") || result === undefined || result === null) continue;
      vanished.push(...apply(name.slice(2), result));
    }
    if (vanished.length > 0) onVanished?.(vanished);
  }, [results, apply, onVanished]);

  // The socket to the workspace's object: one per workspace, kept while the tree is on screen.
  const mint = useConsoleGrant();
  const latest = useRef({ apply, onVanished, key });
  latest.current = { apply, onVanished, key };
  const objectTree = useRef<ObjectTree | null>(null);
  useEffect(() => {
    if (workspaceId === null || offline || gatewayOrigin === null) return;
    const tree = openObjectTree({
      gatewayOrigin,
      token: async (refresh) => (await mint({ workspaceId }, refresh)).accessToken,
      onServed: (served) => {
        setServedBy((held) => (served ? workspaceId : held === workspaceId ? null : held));
        setNotServedBy((held) => (served ? (held === workspaceId ? null : held) : workspaceId));
        setObjectServes(workspaceId, served);
      },
      onListing: (folder, page) => {
        const vanished = latest.current.apply(folder, page);
        if (vanished.length > 0) latest.current.onVanished?.(vanished);
      },
    });
    tree.watch(latest.current.key.split("\n"));
    objectTree.current = tree;
    return () => {
      tree.close();
      if (objectTree.current === tree) objectTree.current = null;
      setServedBy(null);
      setNotServedBy(null);
      setObjectServes(workspaceId, false);
    };
  }, [workspaceId, offline, gatewayOrigin, mint]);
  useEffect(() => {
    objectTree.current?.watch(key.split("\n"));
  }, [key]);
}
/** The listing as `listFiles` hands it to the console: the result's `kind` tag dropped. */
function withoutKind(result: FolderListing & { kind?: string }): FolderListing {
  const { kind: _kind, ...page } = result;
  return page;
}
