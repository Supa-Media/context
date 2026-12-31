/**
 * Who can see a row, set the way a test needs it before the thing it tests: straight into the tree's rows, as the
 * workspace's owner. People set it in the workspace's object (`apps/mcp/src/workspaceStore/accessWrite.js`), whose own
 * tests cover the asking; what reads Convex's rows still has to be tested against them.
 */

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { setAccessRow, type GranteeInput } from "../functions/lib/nodes/setAccess";
import { nodeAt } from "../functions/lib/nodes/paths";
import { resolveEntry, type GranteeRequest } from "../functions/lib/nodes/setGrantees";
import type { TestConvex } from "./fixtures.helpers";

type Place = { workspaceId: Id<"workspaces">; path: string };

const ownerOf = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.run(async (ctx) => {
    const members = await ctx.db.query("workspaceMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).collect();
    const userId = members.find((member) => member.role === "owner")?.userId ?? (await ctx.db.get(workspaceId))!.createdBy!;
    return { userId, role: "owner" as const };
  });

function landed(answer: { ok: boolean; code?: string }, path: string): void {
  if (!answer.ok) throw new Error(`access on ${path} refused: ${answer.code}`);
}

/** A whole tier on a note or a folder, its list kept, as a person's press means it. */
export async function setTier(t: TestConvex, { workspaceId, path, visibility }: Place & { visibility: "private" | "team" }): Promise<void> {
  const actor = await ownerOf(t, workspaceId);
  const kind = /\.\w+$/.test(path) ? ("file" as const) : ("folder" as const);
  landed(await t.mutation(internal.functions.nodesAccess.setAccess, { workspaceId, path, base: visibility, tier: visibility, kind, actor }), path);
}

/** Private, but for one group or person of the workspace, by name. */
export async function setNamed(t: TestConvex, { workspaceId, path, group }: Place & { group: string }): Promise<void> {
  landed(await setList(t, { workspaceId, path, base: "private", grantees: [{ handle: `@${group.replace(/^@+/, "")}`, role: "view" }] }), path);
}

type ListAnswer = { ok: true; version: number } | { ok: false; code: string };

/** A whole list, named as an owner names people, and its base (kept when not given). */
export async function setList(t: TestConvex, { workspaceId, path, base, grantees }: Place & { base?: "private" | "team" | "inherit"; grantees: GranteeRequest[] }): Promise<ListAnswer> {
  const actor = await ownerOf(t, workspaceId);
  const asked = await t.run(async (ctx) => {
    const resolved: GranteeInput[] = [];
    for (const entry of grantees) {
      const grantee = await resolveEntry(ctx, workspaceId, entry, new Map());
      if (grantee === null) return null;
      resolved.push(grantee);
    }
    return { resolved, base: base ?? (await nodeAt(ctx.db, workspaceId, path))?.access?.base ?? "inherit" };
  });
  if (asked === null) return { ok: false, code: "GRANTEE_NOT_FOUND" };
  const named = asked.resolved.filter((grantee) => grantee.kind !== "members" && grantee.kind !== "accounts");
  // The mutation, so the change reaches whatever watches the rows; only the two built-in grantees need the writer itself.
  if (named.length === asked.resolved.length) {
    return await t.mutation(internal.functions.nodesAccess.setAccess, { workspaceId, path, base: asked.base, grantees: named, actor });
  }
  return await t.run(async (ctx) => await setAccessRow(ctx, { workspaceId, path, base: asked.base, grantees: asked.resolved, actor }));
}
