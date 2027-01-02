/**
 * The folders on screen, kept live from the workspace's object (decided by the owner, 2026-11-01).
 *
 * The root, every expanded folder and the folder being viewed are watched over one socket to the object
 * (`objectTree.ts`), which sends each listing at this person's clearance and again when it changes: a colleague, an
 * agent, another tab of this person's. Each lands here as the server's answer for that folder. Nothing else watches the
 * tree (SUPA-93): while the socket is down the listings on screen stay, and it is opened again.
 *
 * A refusal (membership taken away) reaches a folder through `refresh`, which clears it: a listing kept after a refusal
 * shows what was withheld. Whether the object serves is also written to `objectServes`, which the file actions read
 * when they run.
 */
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { gatewayOriginFrom } from "../../../meetings/gateway";
import { MCP_ENDPOINT } from "../../placeholderData";
import { openObjectTree, type ObjectTree } from "./objectTree";
import { setObjectServes } from "./objectServes";
import { deviceFirst } from "../../../offline/deviceFirst";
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
  /**
   * Something this person may see changed in the workspace, in a folder on screen or not. Said only where nothing else
   * says it: a device that keeps a copy has a socket of its own for that (`useNodeFeed.ts`). Never for the first answer,
   * which describes what opening the workspace already asked for.
   */
  onChanged?: () => void;
  offline: boolean;
}

/** The files one answer lists, for telling which of them a later answer dropped. */
export function vanishedFiles(before: ReadonlySet<string> | undefined, page: FolderListing): string[] {
  if (before === undefined) return [];
  const now = new Set(page.entries.filter((entry) => entry.kind === "file").map((entry) => entry.path));
  return [...before].filter((path) => !now.has(path));
}

export function useLiveTree(deps: LiveTreeDeps): void {
  const { workspaceId, expanded, selectedPath, listings, commitLive, onVanished, onChanged, offline } = deps;
  const selectedIsFolder = selectedPath !== null && (listings[selectedPath] !== undefined || !opensAsDocument(selectedPath));
  const key = useMemo(
    () => liveFolders(expanded, selectedPath, selectedIsFolder).join("\n"),
    [expanded, selectedPath, selectedIsFolder],
  );

  const gatewayOrigin = gatewayOriginFrom(MCP_ENDPOINT);

  // What was last laid down per folder, so an unchanged answer redraws nothing.
  const applied = useRef<{ workspaceId: string | null; pages: Map<string, string>; files: Map<string, Set<string>> }>({
    workspaceId: null,
    pages: new Map(),
    files: new Map(),
  });
  if (applied.current.workspaceId !== workspaceId) applied.current = { workspaceId, pages: new Map(), files: new Map() };

  /** Lay one server answer down, unless it is the one already laid; the files it dropped are returned. */
  const apply = useCallback(
    (folder: string, result: FolderListing): string[] => {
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

  // The socket to the workspace's object: one per workspace, kept while the tree is on screen.
  const mint = useConsoleGrant();
  const latest = useRef({ apply, onVanished, onChanged, key });
  latest.current = { apply, onVanished, onChanged, key };
  const objectTree = useRef<ObjectTree | null>(null);
  useEffect(() => {
    if (workspaceId === null || offline || gatewayOrigin === null) return;
    let seen: string | null = null;
    const tree = openObjectTree({
      gatewayOrigin,
      head: !deviceFirst(),
      onHead: (token) => {
        const before = seen;
        seen = token;
        if (before !== null && before !== token) latest.current.onChanged?.();
      },
      token: async (refresh) => (await mint({ workspaceId }, refresh)).accessToken,
      onServed: (served) => setObjectServes(workspaceId, served),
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
