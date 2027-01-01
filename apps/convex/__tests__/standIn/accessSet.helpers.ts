/**
 * A workspace's whole access set as its workspace object keeps it (`apps/mcp/src/workspaceStore/accessRows.js`):
 * every row that carries a setting, before any overlay, with what the overlays need to be applied in the object the
 * way `accessRowsOf` applies them here. Sent beside the rendered rules, from the same transaction, so
 * the object can render its own and compare (`docs/decisions/storage-and-credentials/object-row-writes.md`).
 */

import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { pinnedContextWorkspace } from "../../functions/lib/pinnedContext";
import { accessStateOf, accessVersionOf, settingRowsOf } from "../../functions/lib/nodes/accessRows";
import { livePending } from "../../functions/lib/nodes/pendingAccess";
import type { Grantee } from "../../functions/lib/nodes/rowAccess";
import { sealsChatHomes } from "../../functions/lib/nodes/sealedChats";
import { chatHomeKeys } from "../../functions/lib/nodes/firstAccess";

export interface ObjectAccessSet {
  version: number;
  rows: { token: string; kind: "file" | "folder"; path: string; base?: "private" | "team"; grantees: Grantee[] }[];
  pending: { path: string; kind: "file" | "folder"; base: "private" | "team"; at: number }[];
  /** `accounts` grants are honoured here: the pinned workspace (`withAccountsHonoured`). */
  accounts: boolean;
  /** The chat homes are sealed here (`withSealedChats`). */
  sealsChats: boolean;
  /**
   * Where the homes are sealed here, each home's chat key by its words, so the object places a new note in a home in
   * that chat's Tex object as `texHome.ts` `chatKeyOfHome` does, without asking (2026-11-20, Dev2: no note save needs
   * Convex). Words two chats share are left out, as `chatKeyOfHome` answers none for them.
   */
  chatHomes?: Record<string, string>;
  /** Always 0: no move is made here part way any more. The object still reads the field. */
  moving: number;
  /**
   * Every `user` and `email` grantee carries its `grantedBy` when its grant has one: the rows came from the scan, or
   * from a snapshot built with granters (`nodeAccessState.snapshotGranters`). Without it the object cannot apply the
   * block rule, so it resolves no outsider from this set (`privacy-from-the-object.md`, the 2026-12-24 entry, point 3).
   */
  granters: boolean;
  /**
   * Every `user` and `email` grantee carries its `grantedAt`: the rows came from the scan, or from a snapshot built
   * with dates (`nodeAccessState.snapshotDates`). `privacy-from-the-object.md`, the Shared with me entry, point 10.
   */
  dated: boolean;
}

export async function objectAccessSet(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<ObjectAccessSet> {
  const state = await accessStateOf(ctx, workspaceId);
  const rows = await settingRowsOf(ctx, workspaceId, state);
  const pinned = await pinnedContextWorkspace(ctx);
  const seals = await sealsChatHomes(ctx, workspaceId);
  return {
    version: await accessVersionOf(ctx, workspaceId),
    rows: rows.map((row) => ({
      token: row.noteId,
      kind: row.kind,
      path: row.path,
      ...(row.base !== undefined ? { base: row.base } : {}),
      grantees: row.grantees.map((grantee) => ({
        kind: grantee.kind,
        id: grantee.id,
        role: grantee.role,
        ...(grantee.grantedBy !== undefined ? { grantedBy: grantee.grantedBy } : {}),
        ...(grantee.grantedAt !== undefined ? { grantedAt: grantee.grantedAt } : {}),
      })),
    })),
    pending: livePending(state?.pending, Date.now()).map((entry) => ({ path: entry.path, kind: entry.kind, base: entry.base, at: entry.at })),
    accounts: pinned !== null && pinned._id === workspaceId,
    sealsChats: seals,
    ...(seals ? { chatHomes: await chatHomeKeys(ctx) } : {}),
    moving: 0,
    // `settingRowsOf` scans when no snapshot is stored, and the scan reads every grant's `grantedBy`.
    granters: state?.snapshot === undefined || state.snapshotGranters === true,
    dated: state?.snapshot === undefined || state.snapshotDates === true,
  };
}
