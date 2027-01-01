/**
 * Convex's rows as the queries production had until 2026-12-31, loaded in the tests as `functions/testRows`
 * (`test.setup.ts`), for the worlds whose notes have no workspace object (`objectTreeStore.helpers.ts`).
 */
import { v } from "convex/values";
import { internalQuery } from "../../_generated/server";
import { clearanceOf } from "../../functions/lib/clearance";
import { listingValidator } from "../../functions/lib/filesFns/validators";
import { folderJobsAndClaims } from "../../functions/lib/nodes/folderJobs";
import { located, nodeAt, nodePaths } from "../../functions/lib/nodes/paths";
import { accessVersionOf } from "../../functions/lib/nodes/accessRows";
import { copyStale } from "../../functions/lib/nodes/treeCopyStop";
import { objectAccessSet } from "./accessSet.helpers";
import { chatRulesFrom, chatTokens } from "../../../mcp/src/workspaceStore/chatRules.js";
import { listFolderFromNodes, treeServesNow } from "./listingRows.helpers";
import { authorizeGrant, visibleGrantedPaths } from "./outsider.helpers";
import { privacyEtagAt, readerMirror, readerViewFor } from "./readerRules.helpers";
import { siteRootOfRows } from "./siteRoot.helpers";
import { TAKEN_PATHS, treeTaken } from "./treeTaken.helpers";

/** Rows one `listLive` call returns at most. */
const LIST_CAP = 2_000;

const rowValidator = v.object({
  path: v.string(),
  etag: v.optional(v.string()),
  size: v.optional(v.number()),
  uploaded: v.optional(v.number()),
  noteId: v.optional(v.string()),
});

const mirrorValidator = v.object({
  etag: v.optional(v.string()),
  invalid: v.boolean(),
  folders: v.array(v.object({ prefix: v.string(), visibility: v.string() })),
  notes: v.array(v.object({ path: v.string(), visibility: v.string() })),
  /** Set on a reader's mirror in rows mode: `folders` and `notes` are the rows' judgement, not file text. */
  rows: v.optional(v.boolean()),
});

/**
 * Live file rows in the tree's order (`TreePaths.walk`), from just after `after`. Capped at
 * `LIST_CAP`; `cursor` is the last path returned when there may be more. `root` keeps the walk
 * inside one folder: a folder's listing used to read on past its last row to the cap, through
 * the rest of the tree, which was most of this query's database reads (Convex invoice, owner
 * 2026-10-30).
 */
export const listLive = internalQuery({
  args: { workspaceId: v.id("workspaces"), after: v.optional(v.string()), limit: v.number(), root: v.optional(v.string()) },
  returns: v.object({
    rows: v.array(rowValidator),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { workspaceId, after, limit, root }) => {
    const size = Math.max(1, Math.min(Math.floor(limit), LIST_CAP));
    const rows: {
      path: string;
      etag?: string;
      size?: number;
      uploaded?: number;
      noteId?: string;
    }[] = [];
    await (
      await nodePaths(ctx.db, workspaceId)
    ).walk(root ?? "", after, (doc) => {
      if (doc.kind !== "file" || doc.goneAt !== undefined) return;
      rows.push({
        path: doc.path,
        etag: doc.etag,
        size: doc.size,
        uploaded: doc.uploaded,
        ...(doc.noteId === undefined ? {} : { noteId: doc.noteId }),
      });
      return rows.length < size;
    });
    const cursor = rows.length >= size ? rows[rows.length - 1].path : null;
    return { rows, cursor };
  },
});

/**
 * Whether the tree answers this workspace's walks (its `nodeTrees` row is
 * `ready`), and with which rules: read in one transaction, so a walk never
 * pairs a served tree with rules from before the check. `null` is "not
 * served", never "ask the bucket".
 */
export const served = internalQuery({
  // `guest`: the rules a pin reader is judged by (`lib/pinnedReaders.ts`). A member's when absent.
  args: {
    workspaceId: v.id("workspaces"),
    audience: v.optional(v.union(v.literal("member"), v.literal("guest"))),
  },
  returns: v.union(v.null(), v.object({ mirror: v.union(v.null(), mirrorValidator) })),
  handler: async (ctx, { workspaceId, audience }) => {
    if (!(await treeServesNow(ctx.db, workspaceId))) return null;
    // A workspace on its object that could not answer is not served: nothing falls back to Convex (SUPA-93).
    if (await copyStale(ctx, workspaceId)) return null;
    return { mirror: await readerMirror(ctx, workspaceId, audience ?? "member") };
  },
});

export const listServed = internalQuery({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    scope: v.union(v.literal("private"), v.literal("team")),
    grantedNames: v.optional(v.array(v.string())),
  },
  returns: v.union(v.null(), listingValidator),
  handler: async (ctx, { workspaceId, path, scope, grantedNames }) => {
    if (!(await treeServesNow(ctx.db, workspaceId))) return null;
    // A workspace on its object that could not answer is not served: nothing falls back to Convex (SUPA-93).
    if (await copyStale(ctx, workspaceId)) return null;
    const listing = await listFolderFromNodes(ctx, workspaceId, path, clearanceOf(scope, grantedNames ?? []));
    return { kind: "listing" as const, ...listing };
  },
});

/** Which of `paths` the rows hold a file or a folder at, or null while the tree does not serve the workspace. */
export const taken = internalQuery({
  args: { workspaceId: v.id("workspaces"), paths: v.array(v.string()) },
  returns: v.union(v.null(), v.object({ files: v.array(v.string()), folders: v.array(v.string()) })),
  handler: async (ctx, { workspaceId, paths }) => {
    if (paths.length > TAKEN_PATHS) throw new Error("too many paths in one ask");
    if (!(await treeServesNow(ctx.db, workspaceId))) return null;
    return await treeTaken(ctx.db, workspaceId, paths);
  },
});

/** Which folder does each built-in job, and the rows whose job is written on them. */
export const folderJobs = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.any(),
  handler: async (ctx, { workspaceId }) => {
    const { answer, claimed } = await folderJobsAndClaims(ctx.db, workspaceId);
    return { jobs: answer.jobs, roots: answer.roots, claimed };
  },
});

const kindValidator = v.union(v.literal("file"), v.literal("folder"));

/** Where the one live row of this kind holding `noteId` is, as the object's `ws.share.entry` says it. */
export const pathOf = internalQuery({
  args: { workspaceId: v.id("workspaces"), noteId: v.string(), kind: kindValidator },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { workspaceId, noteId, kind }) => {
    const rows = await ctx.db.query("nodes").withIndex("by_workspace_noteId", (q) => q.eq("workspaceId", workspaceId).eq("noteId", noteId)).collect();
    const live = rows.filter((row) => row.goneAt === undefined && row.kind === kind);
    return live.length === 1 ? ((await located(ctx.db, live[0]!))?.path ?? null) : null;
  },
});

/** The live row at `path`, as the object's `ws.share.list` names it. */
export const rowAt = internalQuery({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: v.union(v.null(), v.object({ kind: kindValidator, noteId: v.union(v.null(), v.string()) })),
  handler: async (ctx, { workspaceId, path }) => {
    const row = await nodeAt(ctx.db, workspaceId, path);
    return row === null || row.goneAt !== undefined ? null : { kind: row.kind, noteId: row.noteId ?? null };
  },
});

/** A workspace's owner, whose change a file operation's own tier is. */
export const ownerOf = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(v.null(), v.id("users")),
  handler: async (ctx, { workspaceId }) =>
    (await ctx.db.query("workspaceMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).collect()).find((member) => member.role === "owner")?.userId ?? null,
});

/** The grant an outsider holds on what the locator names, and, for a folder, the paths under it that open to them. */
export const grant = internalQuery({
  args: { userId: v.id("users"), workspaceId: v.id("workspaces"), noteId: v.optional(v.string()), path: v.optional(v.string()) },
  returns: v.union(v.null(), v.object({ path: v.string(), kind: v.union(v.literal("file"), v.literal("folder")), names: v.array(v.string()), canEdit: v.boolean(), visible: v.array(v.string()) })),
  handler: async (ctx, args) => {
    const found = await authorizeGrant(ctx, args);
    if (found === null) return null;
    const under: string[] = [];
    if (found.kind === "folder") await (await nodePaths(ctx.db, args.workspaceId)).walk(found.path, undefined, (doc) => void under.push(doc.path));
    return { ...found, visible: await visibleGrantedPaths(ctx, { userId: args.userId, workspaceId: args.workspaceId, paths: under }) };
  },
});

/** The rules the rows render for an audience, or for a chat's names. */
export const authority = internalQuery({
  args: { workspaceId: v.id("workspaces"), audience: v.optional(v.union(v.literal("member"), v.literal("guest"))), chatNames: v.optional(v.array(v.string())) },
  returns: v.object({
    etag: v.string(),
    folders: v.array(v.object({ prefix: v.string(), visibility: v.string() })),
    notes: v.array(v.object({ path: v.string(), visibility: v.string() })),
    accessVersion: v.number(),
    readOnly: v.optional(v.object({ folders: v.array(v.string()), notes: v.array(v.string()) })),
  }),
  handler: async (ctx, { workspaceId, audience = "member", chatNames }) => {
    const view = await readerViewFor(ctx, workspaceId, chatNames === undefined ? audience : "guest");
    const accessVersion = await accessVersionOf(ctx, workspaceId);
    const held = {
      folders: view.judged.rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis as string })),
      notes: [...view.judged.overrides].map(([path, visibility]) => ({ path, visibility: visibility as string })),
      accessVersion,
    };
    // A chat's reading is the object's own code, not a copy of it.
    return { etag: privacyEtagAt(view.mirror, accessVersion), ...(chatNames === undefined ? held : chatRulesFrom(held, chatTokens(chatNames)!)) };
  },
});

/** The whole access set the rows hold, as an object keeps it: what `fillObject.helpers.ts` starts one from. */
export const accessSet = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.any(),
  handler: async (ctx, { workspaceId }) => await objectAccessSet(ctx, workspaceId),
});

/** The folder doing the website's job (`siteRoot.helpers.ts`). */
export const siteRoot = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.string(),
  handler: async (ctx, { workspaceId }) => await siteRootOfRows(ctx.db, workspaceId),
});
