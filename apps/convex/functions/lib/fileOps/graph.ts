/**
 * The console map's graph: every note one caller may see, and the links between them.
 *
 * The workspace's tree says which notes there are, and its object reads every note's links out of the text it holds
 * (`lib/nodes/linkTable.ts`). Nothing is read from a bucket, and no graph is stored.
 *
 * ## What a caller can and cannot learn here
 *
 * Both hold every note, private ones included, regardless of who asks. So everything that leaves this function is
 * decided from the set of notes the caller may see, and from nothing else:
 *
 *  - a node is a path that passes the caller's own `canSee` and is not plumbing, the same filter `notePathIndex`
 *    applies;
 *  - an edge exists only when **both** of its ends are nodes, so a link to or from a note the caller cannot see is not
 *    drawn, not counted, and not half-drawn to a placeholder;
 *  - a bare `[[name]]` resolves to a file-name match **among the nodes** only, so the same answer comes back whether or
 *    not a hidden note carries that name;
 *  - `truncated` compares visible counts to the caps, and `behind` is one bit about the whole workspace.
 */

import { canSee, isPlumbing } from "../privacy";
import type { Clearance } from "../clearance";
import { isIndexableNote } from "../../../../mcp/src/search/indexable.js";
import { isServedStore, servedKeys } from "../nodes/manifestStore";
import { linkTableOf, type LinkTable } from "../nodes/linkTable";
import type { FileStore } from "./store";
import { loadPrivacyState } from "./privacyState";

/**
 * Notes and links in the original answer, one object per note. Clients that
 * predate the compact answer still ask for it, and get the floor they always
 * got.
 */
export const GRAPH_NODE_CAP = 5_000;
export const GRAPH_EDGE_CAP = 20_000;

/**
 * Every note, in the compact answer (decided by the owner, 2026-10-08: "I
 * want us to show all, but of course if an area is too dense we may not see
 * details until we zoom in"). These are ceilings on what one answer may
 * carry, not a reading choice: at roughly 60 bytes a path and a few per link
 * they keep the answer to a few megabytes.
 */
export const GRAPH_ALL_NODE_CAP = 60_000;
export const GRAPH_ALL_EDGE_CAP = 150_000;

/**
 * Items per chunk of the compact answer. A Convex array holds at most 8,192,
 * so a whole workspace travels as arrays of arrays.
 */
export const GRAPH_CHUNK = 8_000;

export interface WorkspaceGraphResult {
  /** Sorted by path. */
  nodes: { path: string; title: string }[];
  /** Index pairs into `nodes`, source first. No self-links, no duplicates. */
  edges: [number, number][];
  /** A cap cut the answer, so it is a floor rather than the whole workspace. */
  truncated: boolean;
  /** Every note the caller may see, drawn or not: "showing 5,000 of `noteCount`". */
  noteCount: number;
  /** The link cap cut links between notes that are drawn. */
  linksCut: boolean;
  /**
   * The compact answer, when asked for: every node's path, in order, and the
   * links as a flat list of index pairs, both split into chunks of at most
   * `GRAPH_CHUNK`. `nodes` and `edges` are empty then; a title is the file
   * name (`titleOf`), so it does not travel.
   */
  pathChunks?: string[][];
  linkChunks?: number[][];
  /**
   * Nothing says what links to what yet, or enough notes are waiting on their
   * links to matter (`linksBehind`): "the map is catching up".
   */
  behind: boolean;
  /**
   * Neither the tree nor the links answered. Distinct from an empty workspace: an empty node list alone would tell
   * somebody their notes are not there when nothing looked.
   */
  indexMissing: boolean;
}

/** `1-projects/launch.md` → `launch`. Cheap on purpose: no body read. */
export function titleOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.endsWith(".md") ? name.slice(0, -3) : name;
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function decoded(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

/**
 * When the map says it is catching up: only once enough notes are waiting on
 * their links to make a visible difference. Every save of text leaves its note
 * unparsed until the next fill pass, which a map read schedules, so in a
 * workspace somebody is writing in a few notes are almost always waiting; a
 * notice for those would be on nearly every time anybody opened the map, and
 * would read as stuck. Below this the map draws what it has and its next
 * refresh brings the rest in. One bit leaves the server, never the count,
 * which includes notes the caller may not see.
 */
export const LINKS_BEHIND_MIN = 20;
export const LINKS_BEHIND_SHARE = 0.05;

export function linksBehind(unparsed: number, notes: number): boolean {
  return unparsed > 0 && unparsed >= Math.max(LINKS_BEHIND_MIN, notes * LINKS_BEHIND_SHARE);
}

/** Every note path and every link, from the table; `null` when it cannot be read. */
async function readLinkTable(table: LinkTable): Promise<{ paths: string[]; links: string[][] } | null> {
  try {
    return await table.read();
  } catch {
    return null;
  }
}

export async function workspaceGraph(
  store: FileStore,
  clearance: Clearance,
  options: { nodeCap?: number; edgeCap?: number; compact?: boolean } = {},
): Promise<WorkspaceGraphResult> {
  const compact = options.compact === true;
  const nodeCap = options.nodeCap ?? (compact ? GRAPH_ALL_NODE_CAP : GRAPH_NODE_CAP);
  const edgeCap = options.edgeCap ?? (compact ? GRAPH_ALL_EDGE_CAP : GRAPH_EDGE_CAP);
  const table = linkTableOf(store);
  // The tree says which notes exist and where they are drawn now, pending moves folded in; the link table says what
  // links to what. Nothing is read from a bucket.
  const served = isServedStore(store);
  const [state, tableRows, treePaths] = await Promise.all([
    loadPrivacyState(store),
    table === null ? Promise.resolve(null) : readLinkTable(table),
    served
      ? servedKeys(store).then((keys) => keys.filter((key) => isIndexableNote(key)), () => null)
      : Promise.resolve(null),
  ]);
  const isVisible = (path: string) =>
    !isPlumbing(path) &&
    canSee(path, clearance.scope, state.rules, state.overrides, clearance.names);

  if (treePaths === null && tableRows === null) {
    return { nodes: [], edges: [], truncated: false, noteCount: 0, linksCut: false, behind: true, indexMissing: true };
  }

  const visible = new Set<string>();
  for (const path of treePaths ?? tableRows!.paths) if (isVisible(path)) visible.add(path);
  const sorted = [...visible].sort();
  let truncated = sorted.length > nodeCap;
  let linksCut = false;
  const nodes = shareOfNotes(sorted, nodeCap).map((path) => ({ path, title: titleOf(path) }));
  const indexOf = new Map(nodes.map((node, position) => [node.path, position]));

  // File name → node, for the bare-wikilink fallback. Built from the nodes and
  // only the nodes — see the header on why that is the privacy property.
  const byName = new Map<string, number | null>();
  for (const [path, position] of indexOf) {
    const name = nameOf(path);
    byName.set(name, byName.has(name) ? null : position);
  }
  const targetOf = (link: string): number | undefined => {
    const direct = indexOf.get(link) ?? indexOf.get(decoded(link));
    if (direct !== undefined) return direct;
    const unique = byName.get(nameOf(decoded(link)));
    return unique === null ? undefined : unique;
  };
  // A bare `[[name]]` from the table: the note of that name beside the one
  // linking, else the one drawn note carrying the name. Both looked up among the nodes only.
  const namedTarget = (from: string, name: string): number | undefined => {
    const file = name.endsWith(".md") || /\.[a-z0-9]{1,8}$/i.test(name) ? name : `${name}.md`;
    const folder = from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "";
    const beside = indexOf.get(`${folder}${file}`);
    if (beside !== undefined) return beside;
    const unique = byName.get(file);
    return unique === null ? undefined : unique;
  };

  const edges = new Map<string, [number, number]>();
  const addEdge = (source: number, target: number | undefined) => {
    if (target === undefined || target === source) return;
    const pair = `${source}>${target}`;
    if (edges.has(pair)) return;
    if (edges.size >= edgeCap) {
      truncated = true;
      linksCut = true;
      return;
    }
    edges.set(pair, [source, target]);
  };

  let behind: boolean;
  if (tableRows !== null) {
    behind = linksBehind(table!.unparsed, tableRows.paths.length);
    for (const [physical, kind, target] of tableRows.links) {
      const source = isVisible(physical) ? indexOf.get(physical) : undefined;
      if (source === undefined) continue;
      addEdge(source, kind === "name" ? namedTarget(physical, target) : targetOf(target));
    }
  } else {
    // Notes from the tree, and nothing yet that says what links to what.
    behind = true;
  }

  const sortedEdges = [...edges.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const common = { truncated, noteCount: sorted.length, linksCut, behind, indexMissing: false };
  if (!compact) return { nodes, edges: sortedEdges, ...common };
  return {
    nodes: [],
    edges: [],
    pathChunks: chunks(nodes.map((node) => node.path), GRAPH_CHUNK),
    linkChunks: chunks(sortedEdges.flat(), GRAPH_CHUNK),
    ...common,
  };
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size));
  return out;
}

/**
 * Which notes a capped map draws, sorted by path: every folder keeps a share.
 *
 * The cap used to take the first `cap` paths A to Z, so a personal workspace
 * whose inbox held thousands of mail notes drew nothing after `0-inbox/`, and
 * the map said only that it showed "the first part". Now the cap is shared
 * the way water fills jars, level by level: each folder at this level gets an
 * equal share, a folder that needs less gives the rest back, and each folder
 * splits what it got among its own subfolders the same way. Notes directly
 * in a folder are one more jar, and a jar too small for them keeps the last by
 * path, which for dated names (`2026-10-07-…`) is the newest. Every folder
 * that has a visible note appears whenever the cap allows one per folder.
 */
export function shareOfNotes(sorted: readonly string[], cap: number): string[] {
  if (sorted.length <= cap) return [...sorted];
  const picked = pick(sorted, Math.max(0, cap), 0);
  return picked.sort();
}

function pick(paths: readonly string[], cap: number, depth: number): string[] {
  if (cap <= 0) return [];
  if (paths.length <= cap) return [...paths];
  const here: string[] = [];
  const folders = new Map<string, string[]>();
  for (const path of paths) {
    const parts = path.split("/");
    if (parts.length <= depth + 1) {
      here.push(path);
      continue;
    }
    const folder = parts[depth];
    const list = folders.get(folder);
    if (list) list.push(path);
    else folders.set(folder, [path]);
  }
  const jars: Array<{ size: number; take: (n: number) => string[] }> = [
    ...[...folders.values()].map((list) => ({ size: list.length, take: (n: number) => pick(list, n, depth + 1) })),
    ...(here.length > 0 ? [{ size: here.length, take: (n: number) => here.slice(here.length - n) }] : []),
  ];
  const shares = fillJars(jars.map((jar) => jar.size), cap);
  return jars.flatMap((jar, index) => jar.take(shares[index]));
}

/** Split `cap` across jars of these sizes: equal levels, smaller jars full. */
function fillJars(sizes: readonly number[], cap: number): number[] {
  const shares = sizes.map(() => 0);
  let left = cap;
  let open = sizes.map((_, index) => index).filter((index) => sizes[index] > 0);
  while (left > 0 && open.length > 0) {
    const level = Math.floor(left / open.length);
    if (level === 0) {
      // Fewer notes left than jars: one each, biggest jars first.
      const order = [...open].sort((a, b) => sizes[b] - shares[b] - (sizes[a] - shares[a]) || a - b);
      for (const index of order.slice(0, left)) shares[index] += 1;
      break;
    }
    for (const index of open) {
      const add = Math.min(level, sizes[index] - shares[index]);
      shares[index] += add;
      left -= add;
    }
    open = open.filter((index) => shares[index] < sizes[index]);
  }
  return shares;
}
