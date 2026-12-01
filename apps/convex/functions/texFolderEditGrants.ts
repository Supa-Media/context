/**
 * Edit grants and team bases already on a person's Tex folder, counted and taken away (Architect, 2026-11-30:
 * "count any existing edit grants on a tex/ folder (a number only, no names), revoke any you find, and paste the
 * count"; a team base there is an edit share in effect). New ones are refused where a row's access is written
 * (`lib/nodes/setAccess.ts`, `workspaceStore/accessWrite.js`); this is for the ones made before. It also counts, and
 * leaves alone, the personal workspaces with an edit grant on a folder above the Tex folder (`above`), which nothing
 * refuses yet (Architect: report the number).
 *
 * Run from the `Tex folder edit grants` workflow, whose log is public: it answers counts and a cursor only, never a
 * workspace, a path or a name. `dryRun` counts and changes nothing. A revoke rewrites the row's list without its edit
 * grants, through `setAccessRow` as the owner, so the change is audited and reaches an object-home workspace's object
 * as any list change does. Read grants on the row are kept.
 */

import { v } from "convex/values";
import { insideTexFolder, texTeamRefused } from "@context/shared/src/texFolderEdit.cjs";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { texFolderPath } from "./lib/noteIds/texHome";
import { located, nodePaths } from "./lib/nodes/paths";
import { granteeInputOf, setAccessRow, type GranteeInput } from "./lib/nodes/setAccess";

/** Workspaces read per page. */
const PAGE = 50;
/** Named in the audit as the client that acted for the owner. */
export const GUARD_CLIENT = "context_tex_folder_guard";

/** The live rows with a team base at and beneath the Tex folder. */
export async function teamRowsInside(ctx: QueryCtx, workspace: Doc<"workspaces">, texFolder: string): Promise<Doc<"nodes">[]> {
  const rows = await ctx.db
    .query("nodes")
    .withIndex("by_workspace_access", (q) => q.eq("workspaceId", workspace._id).eq("access.base", "team"))
    .collect();
  // Judged at each row's live path: a row's stored path can be one its parents no longer spell, and production held
  // three team rows whose stored path said the Tex folder while the row now lives elsewhere (2026-12-01).
  const paths = await nodePaths(ctx.db, workspace._id);
  const inside: Doc<"nodes">[] = [];
  for (const row of rows) {
    if (row.goneAt !== undefined) continue;
    const live = await located(ctx.db, row, paths);
    if (live !== null && insideTexFolder(live.path, texFolder)) inside.push(live);
  }
  return inside;
}

/**
 * One team base, described for a privacy call with no names (Architect, 2026-11-30): where it sits under the Tex folder
 * (a fixed label, never a name a person gave a file or folder, and how deep), whether it is a file or a folder, how many
 * people other than the owner the workspace lets write (editors) or only read (members) through it, and whether it covers
 * `instructions.md` or the history ledger. Only a dry run answers it.
 */
export type TeamBaseDetail = { at: string; depth: number; kind: "file" | "folder"; writers: number; readers: number; coversInstructions: boolean; coversLedger: boolean; trace?: TeamBaseTrace };

/**
 * Who last wrote a team base, for tracing what puts one back after it was set private (Grok Bot for Architect,
 * 2026-12-01): the workspace's notes home, how long ago the object last wrote the row (`objectAt`), and the last
 * audit events naming the row's path, by action, client id and age only. No name, path or content.
 */
export type TeamBaseTrace = { home: string; objectAtAgoSec: number | null; recent: Array<{ action: string; clientId: string | null; agoSec: number }>; placed: "same" | "moved" | "none" };

/** Audit events read back per workspace when tracing, newest first. */
const TRACE_AUDIT_SCAN = 500;
/** Events kept per team base. */
const TRACE_EVENTS = 5;

async function teamBaseTrace(ctx: QueryCtx, row: Doc<"nodes">, now: number): Promise<TeamBaseTrace> {
  const home = (await ctx.db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", row.workspaceId))
    .first())?.home ?? "bucket";
  const events = await ctx.db
    .query("auditEvents")
    .withIndex("by_workspace_at", (q) => q.eq("workspaceId", row.workspaceId))
    .order("desc")
    .take(TRACE_AUDIT_SCAN);
  const recent = events
    .filter((event) => event.paths.includes(row.path))
    .slice(0, TRACE_EVENTS)
    .map((event) => ({ action: event.action, clientId: event.actorClientId ?? null, agoSec: Math.round((now - event.at) / 1000) }));
  // Whether the row's stored path is where its parents put it now: a row whose parents spell no path is reached by
  // nobody, and a narrowing by its stored path lands on another row or on none.
  const live = await located(ctx.db, row);
  const placed = live === null ? "none" : live.path === row.path ? "same" : "moved";
  return { home, objectAtAgoSec: typeof row.objectAt === "number" ? Math.round((now - row.objectAt) / 1000) : null, recent, placed };
}

/** Folder names Tex itself creates under the Tex folder: the only names of a person's own part that may appear in `at`. */
const TEX_OWN_FOLDERS = new Set(["transcripts", "heartbeat"]);

/**
 * The fixed label for `at`, so a person's file or folder name never reaches a public log: "(the Tex folder)", the two
 * Tex files by their own names, a Tex-owned folder by its name, and "other" for everything else.
 */
function teamBaseLabel(row: Doc<"nodes">, rel: string, parts: string[]): string {
  if (parts.length === 0) return "(the Tex folder)";
  const lower = rel.toLowerCase();
  if (lower === "instructions.md" || lower === "history.ledger.json") return lower;
  const first = parts[0].toLowerCase();
  // A file named `heartbeat` is a person's, not Tex's folder: only a folder (or something inside one) counts.
  if (TEX_OWN_FOLDERS.has(first) && (parts.length > 1 || row.kind === "folder")) return first;
  return "other";
}

function teamBaseDetail(row: Doc<"nodes">, texFolder: string, members: Doc<"workspaceMembers">[]): TeamBaseDetail {
  const rel = row.path.length > texFolder.length ? row.path.slice(texFolder.length + 1) : "";
  const parts = rel === "" ? [] : rel.split("/");
  const covers = (name: string) => rel.toLowerCase() === name || (row.kind === "folder" && rel === "");
  return {
    at: teamBaseLabel(row, rel, parts),
    depth: parts.length,
    kind: row.kind,
    writers: members.filter((m) => m.role === "editor").length,
    readers: members.filter((m) => m.role === "member").length,
    coversInstructions: covers("instructions.md"),
    coversLedger: covers("history.ledger.json"),
  };
}

const teamBaseDetailValidator = v.object({
  at: v.string(),
  depth: v.number(),
  kind: v.union(v.literal("file"), v.literal("folder")),
  writers: v.number(),
  readers: v.number(),
  coversInstructions: v.boolean(),
  coversLedger: v.boolean(),
  trace: v.optional(
    v.object({
      home: v.string(),
      objectAtAgoSec: v.union(v.number(), v.null()),
      recent: v.array(v.object({ action: v.string(), clientId: v.union(v.string(), v.null()), agoSec: v.number() })),
      placed: v.union(v.literal("same"), v.literal("moved"), v.literal("none")),
    }),
  ),
});

export const sweep = internalMutation({
  // `narrowTeam` sets team bases private; without it they are only counted (Architect, 2026-11-30: narrow them only when
  // none is anything but the instructions note, else Billy decides first).
  args: { dryRun: v.boolean(), narrowTeam: v.optional(v.boolean()), cursor: v.optional(v.string()) },
  returns: v.object({
    dryRun: v.boolean(),
    people: v.number(),
    found: v.number(),
    revoked: v.number(),
    failed: v.number(),
    teamBases: v.number(),
    /** Of `teamBases`, those on anything but `<tex folder>/instructions.md`. */
    teamOther: v.number(),
    narrowed: v.number(),
    above: v.number(),
    teamDetail: v.array(teamBaseDetailValidator),
    done: v.boolean(),
    cursor: v.string(),
  }),
  handler: async (ctx, { dryRun, narrowTeam, cursor }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: PAGE });
    let people = 0;
    let found = 0;
    let revoked = 0;
    let failed = 0;
    let teamBases = 0;
    let teamOther = 0;
    let narrowed = 0;
    let above = 0;
    const teamDetail: TeamBaseDetail[] = [];
    for (const workspace of page.page) {
      if (workspace.kind !== "personal") continue;
      people += 1;
      const texFolder = await texFolderPath(ctx.db, workspace._id);
      if (texFolder === null) continue;
      // A team base in the Tex folder: set private, the narrower answer.
      for (const row of await teamRowsInside(ctx, workspace, texFolder)) {
        if (!texTeamRefused(row.path, texFolder, row.access?.base)) continue;
        teamBases += 1;
        if (row.path.toLowerCase() !== `${texFolder.toLowerCase()}/instructions.md`) teamOther += 1;
        if (dryRun) {
          const members = (await ctx.db
            .query("workspaceMembers")
            .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
            .collect()).filter((m) => m.userId !== workspace.createdBy);
          teamDetail.push({ ...teamBaseDetail(row, texFolder, members), trace: await teamBaseTrace(ctx, row, Date.now()) });
        }
        if (dryRun || narrowTeam !== true) continue;
        const answer = await setAccessRow(ctx, { workspaceId: workspace._id, path: row.path, base: "private", actor: { userId: workspace.createdBy, role: "owner", clientId: GUARD_CLIENT } });
        if (answer.ok) narrowed += 1;
        else failed += 1;
      }
      const edits = (await ctx.db
        .query("nodeAccess")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
        .collect()).filter((grant) => grant.role === "edit");
      if (edits.length === 0) continue;
      const byNode = new Map<string, Doc<"nodeAccess">[]>();
      for (const grant of edits) byNode.set(grant.nodeId, [...(byNode.get(grant.nodeId) ?? []), grant]);
      let aboveHere = false;
      for (const grants of byNode.values()) {
        const row = await ctx.db.get(grants[0].nodeId);
        if (row === null || row.goneAt !== undefined) continue;
        if (texFolder.toLowerCase().startsWith(`${row.path.toLowerCase()}/`)) aboveHere = true;
        if (!insideTexFolder(row.path, texFolder)) continue;
        found += grants.length;
        if (dryRun) continue;
        const done = await revokeEdits(ctx, workspace, row);
        if (done) revoked += grants.length;
        else failed += grants.length;
      }
      if (aboveHere) above += 1;
    }
    return { dryRun, people, found, revoked, failed, teamBases, teamOther, narrowed, above, teamDetail, done: page.isDone, cursor: page.continueCursor };
  },
});

/** The row's own list again, without its edit grants. Shares and derived grants are not the owner's list and stay. */
async function revokeEdits(ctx: MutationCtx, workspace: Doc<"workspaces">, row: Doc<"nodes">): Promise<boolean> {
  const held = await ctx.db
    .query("nodeAccess")
    .withIndex("by_node", (q) => q.eq("nodeId", row._id))
    .collect();
  if (held.some((grant) => grant.role === "edit" && grant.source !== "owner")) return false;
  const kept = held
    .filter((grant) => grant.source === "owner" && grant.role !== "edit")
    .map(granteeInputOf)
    .filter((grantee): grantee is GranteeInput => grantee !== null);
  const answer = await setAccessRow(ctx, {
    workspaceId: workspace._id,
    path: row.path,
    // A row holding a list holds a base; were one missing, private is the narrower answer in a personal workspace.
    base: row.access?.base ?? "private",
    grantees: kept,
    actor: { userId: workspace.createdBy, role: "owner", clientId: GUARD_CLIENT },
  });
  return answer.ok;
}
