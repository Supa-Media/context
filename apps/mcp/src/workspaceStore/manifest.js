/**
 * The agent tools' listing of a workspace (`tree/served.js`), answered by its object from its own rows and rules:
 * the same answer `/gateway/tree/manifest` gives from the Convex tree
 * (`apps/convex/functions/lib/nodes/gatewayManifest.ts`), without the control plane.
 *
 * Every live file row under the folder that the reader may see, judged by the same check every other answer here
 * goes through (`serve.js` `judgeFor`: the reader's audience's rules, `canSee`, failing closed), in UTF-8 byte order
 * (the order a bucket lists in, and the tree's walk), a page at a time. The cursor is the last path handed out, never
 * anything about a row the reader was not given.
 *
 * The refusals are the tree's:
 * - no rules held: `{ served: false }`, and the gateway asks the control plane, as it does today;
 * - a folder the reader cannot see answers as an empty one: no entries, no cursor;
 * - plumbing (`.context/`, any dot folder) reaches nobody: `canSee` refuses it.
 *
 * A Tex guest chat, a guest and a member are judged as their reads are, so a listing never names a note the same
 * reader could not open, and never leaves out one it could.
 */

import { MAX_ANSWER_PATHS } from "./treeChanges.js";
import { compareKeys } from "../tree/served.js";
import { effectiveVisibility, PRIVACY_KEY, visibilityOf } from "../privacy/engine.js";
import { folderPathOf, folderVisibleAtScope } from "./listing.js";
import { FILE_SHAPES, LISTED_ABOUTS } from "./rows.js";
import { FRONT_NOTES } from "../lists/grammar.js";

/** Entries one answer carries: the tree's own page (`GATEWAY_PAGE_ENTRIES`). */
export const MANIFEST_PAGE_ENTRIES = 10_000;

/** The deepest a level listing goes (`depth`): a folder page draws its children and their children, never more. */
export const MAX_DEPTH = 3;

/**
 * Whether `rest` (a path below the listed folder) is within `depth` levels of it: a file directly in it is level 1.
 * One more level is kept for front notes alone (`about.md` and the rest), so a subfolder at the last level is still
 * described by its own front matter. `null` keeps everything, the whole subtree.
 */
export function withinDepth(rest, depth) {
  if (depth === null) return true;
  const segments = rest.split("/").length;
  if (segments <= depth) return true;
  return segments === depth + 1 && FRONT_NOTES.includes(rest.slice(rest.lastIndexOf("/") + 1));
}

/** `fields.depth` as a whole number from 1 to `MAX_DEPTH`, `null` for none, `undefined` for one this listing refuses. */
export function depthOf(raw) {
  if (raw === undefined || raw === null) return null;
  return Number.isInteger(raw) && raw >= 1 && raw <= MAX_DEPTH ? raw : undefined;
}

/** `fields.only` for the `about.md` notes alone. */
export const ONLY_ABOUTS = "abouts";

/** A level's rows and the `about.md` rows below it, each once: either read can hold a row of the other's. */
function withAbouts(level, abouts, prefix, depth) {
  const within = (row) => withinDepth(row.path.slice(prefix.length), depth);
  return [...level.filter(within), ...abouts.filter((row) => !within(row))];
}

/** A cursor is one path the reader was given. */
function cursorOf(raw) {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string" || raw.length > 1024 || raw.includes("\0")) return { ok: false };
  return { ok: true, value: raw };
}

// Keep one raw folder level per workspace for a paged query. The trigger-backed
// stamp includes the file sequence and random rollback mark. Rejudge every row
// below on every request, including a hit. Never retain an unbounded listing.
const levels = new WeakMap();
function queryLevel(rows, prefix, stamp) {
  const last = levels.get(rows);
  if (last && last.prefix === prefix && last.stamp === stamp) return last.level;
  const level = rows.filesWithin(prefix, 1, null, MANIFEST_PAGE_ENTRIES);
  if (level === null) return null;
  if (level.length <= 4096 && typeof stamp === "string" && stamp.length <= 8192 &&
      level.reduce((n, row) => n + row.path.length + (row.noteId?.length ?? 0) +
        (row.storageKey?.length ?? 0) + (row.etag?.length ?? 0), 0) <= 512 * 1024) {
    levels.set(rows, { prefix, stamp, level });
  }
  return level;
}

/**
 * One page of the keys the reader may see under `fields.folder`: the whole subtree, or with `fields.depth` only the
 * levels a folder page draws (`withinDepth`), judged only for those, so a page of one folder never judges the rest.
 * With `fields.only: "abouts"`, only the folders' own `about.md` notes, read on their own index, for a caller that
 * wants each area's note and none of the files beside it (`organization/organizationFiles.js`); with a depth as well,
 * those levels and every `about.md` below them (`orient/area.js` `seatEntries`).
 *
 * @param {ReturnType<import("./rows.js").workspaceRows>} rows
 * @param {{folder?: string, cursor?: string, limit?: number, depth?: number, only?: string, queryStamp?: boolean}} fields
 * @param {{clearance: {scope: "private"|"team", names: ReadonlySet<string>}|null, parsed: {rules: object[], overrides: Map<string, string>}|null, sees: (row: object|null) => boolean}} judge
 */
export function manifestPage(rows, fields, judge) {
  const folder = folderPathOf(fields?.folder ?? "");
  const cursor = cursorOf(fields?.cursor);
  const depth = depthOf(fields?.depth);
  const only = fields?.only ?? null;
  if (folder === null || !cursor.ok || depth === undefined || (only !== null && only !== ONLY_ABOUTS) || judge.clearance === null || judge.parsed === null) return { served: false };
  const { rules, overrides } = judge.parsed;
  const prefix = folder === "" ? "" : `${folder}/`;
  const limit = Math.max(1, Math.min(MANIFEST_PAGE_ENTRIES, Number.isFinite(fields?.limit) ? Math.floor(fields.limit) : MANIFEST_PAGE_ENTRIES));
  // Read whether or not the folder may be seen, so a hidden folder costs what a visible one does.
  // The `about.md` notes alone walk their own index; with a depth too, the answer is both (the levels and every
  // `about.md` below them) in one call, read as a listing is and judged only for the rows kept.
  // With a depth, what is deeper is jumped over (`levelRows.js`): which rows are read turns on the paths alone, never
  // on who asks.
  const abouts = only === ONLY_ABOUTS ? rows.filesUnder(prefix, cursor.value, null, LISTED_ABOUTS) : [];
  const stamp = fields.queryStamp === true ? rows.queryStamp(judge) : undefined;
  let under;
  if (depth === null) {
    under = only === ONLY_ABOUTS ? abouts : rows.filesUnder(prefix, cursor.value, null, FILE_SHAPES.LISTED);
  } else {
    const level = stamp !== undefined && depth === 1 && cursor.value === null && only === null
      ? queryLevel(rows, prefix, stamp)
      : rows.filesWithin(prefix, depth, cursor.value);
    under = level === null ? null : withAbouts(level, abouts, prefix, depth);
  }
  if (folder !== "" && !folderVisibleAtScope(folder, judge.clearance, rules, overrides)) return { served: true, entries: [], cursor: null };
  if (under === null) return { served: true, error: "query_budget_exceeded" };
  const visible = under
    .filter((row) => (cursor.value === null || compareKeys(row.path, cursor.value) > 0) && judge.sees(row))
    .sort((a, b) => compareKeys(a.path, b.path));
  const page = visible.slice(0, limit);
  return {
    served: true,
    ...(fields.queryStamp === true ? { stamp } : {}),
    entries: page.map((row) => ({
      path: row.path,
      ...(typeof row.etag === "string" && row.etag !== "" ? { etag: row.etag } : {}),
      ...(Number.isFinite(row.size) ? { size: row.size } : {}),
      ...(Number.isFinite(row.uploaded) ? { updatedAt: row.uploaded } : {}),
      ...(typeof row.noteId === "string" && row.noteId !== "" ? { noteId: row.noteId } : {}),
    })),
    cursor: visible.length > limit ? page[page.length - 1].path : null,
  };
}

/** Folders one children ask may name: a note's path, root to parent, in one call. */
export const CHILDREN_FOLDERS = 8;

/** Rows one step of a level's walk reads: few right after a jump over a subfolder, more while none is found. */
const LEVEL_FIRST_ROWS = 8;
const LEVEL_MOST_ROWS = 512;

/**
 * One key per immediate child of `prefix` the reader may see, in byte order, without walking the subtrees: the rows
 * are read in path order a few at a time, and once a key under a subfolder is seen the walk starts again past that
 * subfolder's last possible path (`<folder>0`: "0" is the byte after "/"). So a level of ten folders holding ten
 * thousand notes reads tens of rows, not all of them (@supa, 2026-12-24: every new connection listed the whole tree
 * for its top-level names). A subfolder none of whose notes the reader sees is still walked to its end, because only
 * each note's own judgment says so.
 */
function firstKeys(rows, prefix, judge) {
  const keys = [];
  let from = null;
  let fromHere = false;
  let size = LEVEL_FIRST_ROWS;
  for (;;) {
    const page = rows.filesUnder(prefix, from, size, FILE_SHAPES.PATHS, fromHere);
    let jumped = false;
    for (const row of page) {
      from = row.path;
      fromHere = false;
      if (!judge.sees(row)) continue;
      keys.push(row.path);
      const rest = row.path.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash === -1) continue;
      from = `${prefix}${rest.slice(0, slash)}0`;
      fromHere = true;
      jumped = true;
      break;
    }
    if (!jumped && page.length < size) return keys;
    size = jumped ? LEVEL_FIRST_ROWS : Math.min(LEVEL_MOST_ROWS, size * 2);
  }
}

/**
 * `ws.rows.children`: for each asked folder, one key per immediate child the reader may see, the first in byte order
 * (a file's own path, or the first visible key under a subfolder): what the name guards (`tree/twins.js`) and the
 * connect sketch (`tree/level.js`) need to know which names a level holds and whether a folder holds anything, without
 * a whole subtree's manifest page. Judged as the manifest is (`manifestPage`): a folder the reader cannot see answers
 * as an empty one, and no rules held is not served. The witnesses are keys the manifest would hand this reader, so the
 * gateway judges them again as it does a listing.
 *
 * @param {ReturnType<import("./rows.js").workspaceRows>} rows
 * @param {{folders?: unknown}} fields
 * @param {Parameters<typeof manifestPage>[2]} judge
 */
export function childrenPage(rows, fields, judge) {
  const asked = Array.isArray(fields?.folders) ? fields.folders.map(folderPathOf) : null;
  if (asked === null || asked.length === 0 || asked.length > CHILDREN_FOLDERS || asked.includes(null)) return { served: false };
  if (judge.clearance === null || judge.parsed === null) return { served: false };
  const { rules, overrides } = judge.parsed;
  const folders = {};
  for (const folder of new Set(asked)) {
    const prefix = folder === "" ? "" : `${folder}/`;
    if (folder !== "" && !folderVisibleAtScope(folder, judge.clearance, rules, overrides)) {
      // One read all the same, so a folder the reader cannot see costs what an empty or missing one does.
      rows.filesUnder(prefix, null, LEVEL_FIRST_ROWS, FILE_SHAPES.PATHS);
      folders[folder] = [];
      continue;
    }
    folders[folder] = firstKeys(rows, prefix, judge).sort(compareKeys);
  }
  return { served: true, folders };
}

/** Entries one tree page carries: the gateway's own page, so most workspaces walk in one call. */
export const TREE_PAGE_ENTRIES = 10_000;

const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** One file as the tree draws it: the one shape a whole list and an answer of what changed both carry. */
function treeEntry(row, { rules, overrides }) {
  const inherited = visibilityOf(row.path, rules);
  const visibility = effectiveVisibility(row.path, rules, overrides);
  return {
    path: row.path,
    ...(typeof row.etag === "string" && row.etag !== "" ? { etag: row.etag } : {}),
    ...(Number.isFinite(row.size) ? { size: row.size } : {}),
    ...(Number.isFinite(row.uploaded) ? { updatedAt: row.uploaded } : {}),
    ...(typeof row.noteId === "string" && row.noteId !== "" ? { noteId: row.noteId } : {}),
    visibility,
    inherited,
    exception: visibility !== inherited,
    readOnly: false,
  };
}

/**
 * The audience a tree ask is judged for, where its answers may be followed by "what changed since"; `null` for a chat,
 * whose rules are made for each call, so nothing here could tell that they had changed.
 */
const followed = (fields) => {
  const audience = fields?.audience ?? "member";
  return audience === "member" || audience === "guest" ? audience : null;
};

/**
 * `ws.rows.tree` with `since`: only what changed since that marker, judged now, or `full` with why (a code for the
 * gateway's log, never sent on). A file at a changed path is an entry, and none there is a path gone; either is named
 * only where this reader may see that path under the rules held now, which are the ones the marker was given under
 * (`treeChanges.js`). A folder is named only as it appears or empties, by the whole list's own folder test.
 */
function changesPage(rows, fields, judge) {
  const audience = followed(fields);
  if (!rows.treeLog || audience === null) return { served: true, full: "not_kept" };
  const found = rows.treeLog.since(fields.since, judge, audience);
  if (found.full !== undefined) return { served: true, full: found.full };
  const { rules, overrides } = judge.parsed;
  const seen = found.paths.filter((path) => path !== PRIVACY_KEY && judge.sees({ path }));
  if (seen.length > MAX_ANSWER_PATHS) return { served: true, full: "many" };
  const entries = [];
  const gone = [];
  for (const path of seen) {
    const row = rows.byPath(path);
    if (row !== null && row.kind === "file") entries.push(treeEntry(row, judge.parsed));
    else gone.push(path);
  }
  const drawn = found.folders.filter(({ path }) => folderVisibleAtScope(path, judge.clearance, rules, overrides));
  const folders = drawn.filter(({ exists }) => exists).map(({ path }) => ({ path, visibility: visibilityOf(path, rules) }));
  const goneFolders = drawn.filter(({ exists }) => !exists).map(({ path }) => path);
  const marker = found.settle(entries.length + gone.length + drawn.length > 0);
  return { served: true, changes: true, entries, gone, folders, goneFolders, marker, manifestUsable: true };
}

/**
 * `ws.rows.tree`: one page of the whole tree for the app's file panel, the shape the control plane's `syncManifest`
 * answers from these same rows (`apps/convex/functions/lib/fileOps/syncManifest.ts`), without the control plane on
 * the way (@supa, 2026-12-16: every browser tab walked the tree through Convex, a thousand rows a call).
 *
 * Each entry carries what the tree draws (`visibility`, `inherited`, `exception`, `readOnly`, as `listing.js`
 * describes a file), and `folders` names every folder the walk passed that `folderVisibleAtScope` would draw for this
 * reader, the root first: derived from **every** key in the page's range, hidden ones included, exactly as
 * `syncManifest` derives it, so a folder whose visible notes are deeper is still drawn and no folder a listing would
 * hide is named. Only the folder test's answer leaves here, never a hidden key.
 *
 * `privacy.md` is the rules the tree holds, never an entry (non-negotiable 3), as the control plane drops it.
 * `apps/convex/__tests__/workspaceObjectManifest.test.ts` runs this and `syncManifest` over one fixture.
 *
 * The first page, asked with `mark`, carries the marker an app may ask what changed since (`changesPage`): the place
 * the list was at as that page was read, so a file saved between two pages of the walk is told again, never lost.
 *
 * @param {ReturnType<import("./rows.js").workspaceRows>} rows
 * @param {{cursor?: string, limit?: number, mark?: boolean, since?: string, audience?: string}} fields
 * @param {Parameters<typeof manifestPage>[2]} judge
 */
export function treePage(rows, fields, judge) {
  const cursor = cursorOf(fields?.cursor);
  if (!cursor.ok || judge.clearance === null || judge.parsed === null) return { served: false };
  if (typeof fields?.since === "string") return changesPage(rows, fields, judge);
  const { rules, overrides } = judge.parsed;
  const audience = followed(fields);
  const marker = fields?.mark === true && cursor.value === null && audience !== null ? rows.treeLog?.mark(judge, audience) ?? null : null;
  const limit = Math.max(1, Math.min(TREE_PAGE_ENTRIES, Number.isFinite(fields?.limit) ? Math.floor(fields.limit) : TREE_PAGE_ENTRIES));
  const under = rows
    .filesUnder("", cursor.value, null, FILE_SHAPES.LISTED)
    .filter((row) => cursor.value === null || compareKeys(row.path, cursor.value) > 0)
    .sort((a, b) => compareKeys(a.path, b.path));

  const entries = [];
  let end = null;
  for (const row of under) {
    if (row.path === PRIVACY_KEY || !judge.sees(row)) continue;
    if (entries.length >= limit) {
      end = entries[entries.length - 1].path;
      break;
    }
    entries.push(treeEntry(row, judge.parsed));
  }

  // The folders of every key this page covers, up to its cursor (to the end on the last page), hidden keys included.
  const folders = [{ path: "", visibility: visibilityOf("", rules) }];
  const asked = new Set([""]);
  for (const row of under) {
    if (end !== null && compareKeys(row.path, end) > 0) break;
    let at = parentOf(row.path);
    while (at !== "" && !asked.has(at)) {
      asked.add(at);
      if (folderVisibleAtScope(at, judge.clearance, rules, overrides)) folders.push({ path: at, visibility: visibilityOf(at, rules) });
      at = parentOf(at);
    }
  }
  return { served: true, entries, folders, cursor: end, truncated: false, manifestUsable: true, ...(marker === null ? {} : { marker }) };
}

/**
 * The object's listings by op, each judged as a read is (`serve.js`): the agent tools' listing, the name guards'
 * one-level question (`tree/twins.js`), and the app's whole tree, served only once the notes live in the object.
 */
export const ROW_PAGES = { "ws.rows.manifest": manifestPage, "ws.rows.children": childrenPage, "ws.rows.tree": treePage };
