/**
 * The `access.md` a "Download as folders" archive carries: who can see what, from the settings on the workspace
 * object's own rows (`ws.share.settings`). The notes themselves are listed and read through the gateway by the app
 * (`prepareArchive.ts`); until 2026-12-31 they were picked here too, by Convex's copy of the rows, which stopped
 * following on 2026-12-26 (SUPA-93).
 *
 * A member's copy names only what they can see: a note they may open, and a folder they may open or that holds one with
 * a setting of its own. An object that cannot answer fails the download, never an archive with a wrong or missing list.
 */

import { ConvexError, v } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { clearanceOf } from "../clearance";
import { renderAccess, type AccessRow } from "../nodes/rowAccess";
import { audienceOfNames } from "../pinnedReaders";
import { canSee } from "../privacy";
import { renderAccessMarkdown, type ExportAccessLine } from "../nodes/exportAccess";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import { callerId } from "./access";
import { fileAccessOf } from "./fileAccess";

export const exportAccessValidator = v.object({ access: v.string() });

export type ExportAccessAnswer = typeof exportAccessValidator.type;

/** A row's setting as the object sends it. */
type Setting = Omit<AccessRow, "base"> & { base: "private" | "team" | null };

const unavailable = () => new ConvexError({ code: "STORAGE_FAILED", message: "Could not read who can see what. Try again." });

/** See `functions/exportAccess.ts`. */
export async function exportAccessHandler(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; folder: string },
): Promise<ExportAccessAnswer> {
  const actorUserId = await callerId(ctx);
  const { role, scope, grantedNames } = await fileAccessOf(ctx, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "member",
  });
  const client = consoleWorkspaceClient(ctx, args.workspaceId, { caller: "exportAccess" });
  const answer = (await client?.shares.settings().catch(() => null)) as { served?: boolean; rows?: Setting[] } | null | undefined;
  if (answer?.served !== true || !Array.isArray(answer.rows)) throw unavailable();

  const rules = renderAccess(
    answer.rows.map(({ base, ...row }) => ({ ...row, ...(base === null ? {} : { base }) })),
    audienceOfNames(grantedNames),
  );
  const clearance = clearanceOf(scope, grantedNames);
  const folder = args.folder === "/" ? "" : args.folder;
  const within = (path: string) => folder === "" || path === folder || path.startsWith(`${folder}/`);
  const visible = (path: string) => canSee(path, clearance.scope, rules.rules, rules.overrides, clearance.names);
  const inside = answer.rows.filter((row) => row.sealed !== true && within(row.path));
  const seen = inside.filter((row) => visible(row.path));
  const shown = inside.filter((row) => visible(row.path) || (row.kind === "folder" && seen.some((one) => one.path.startsWith(`${row.path}/`))));

  const names = role === "owner";
  const lines: ExportAccessLine[] = await ctx.runQuery(internal.functions.nodesAccess.exportAccessState, {
    lines: shown.map(({ path, kind, base, grantees }) => ({
      path,
      kind,
      ...(base === null ? {} : { base }),
      grantees: grantees.map((grantee) => ({ kind: grantee.kind, id: grantee.id, role: grantee.role })),
    })),
  });
  return { access: renderAccessMarkdown(lines, { names }) };
}
