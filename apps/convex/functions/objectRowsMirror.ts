/**
 * What the control plane still does with a tree change a workspace object already took (`POST /gateway/rows/mirror`,
 * `functions/lib/gatewayRoutes/rowsMirror.ts`): the audit line, and whatever outside the object names a moved path. The
 * object holds the workspace's rows and Convex keeps no copy of them
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Convex keeps no copy"), so nothing here writes a row.
 */

import { type Infer, v } from "convex/values";
import { internal } from "../_generated/api";
import { recordAudit, type AuditInput } from "./lib/audit";
import { queueFileLinks } from "./lib/nodes/folderLinks";
import { followFolderSettings } from "./lib/nodes/settingsFollow";
import { isPlumbing } from "./lib/privacy";
import { recordRouteChangeAtHandler } from "./lib/websites/routeChangeAt";
import { internalMutation } from "./lib/rowWatch/mutations";

const moveValidator = v.object({ kind: v.union(v.literal("file"), v.literal("folder")), from: v.string(), to: v.string() });
type Move = Infer<typeof moveValidator>;

const askedValidator = v.object({
  actorUserId: v.string(),
  action: v.union(v.literal("trash"), v.literal("restore"), v.literal("move")),
  files: v.number(),
  /** A move that archived: what was archived and where it went, which a merge's own moves do not say. */
  archived: v.optional(v.object({ from: v.string(), to: v.string() })),
});

/** The audit fields of a trash, restore or move, as the control plane's own ones say them (`lib/filesFns/entries.ts`). */
function movedLine({ from, to }: Move, { action, files, archived }: Infer<typeof askedValidator>): Pick<AuditInput, "action" | "paths" | "details"> {
  if (action === "trash") return { action: "file.archive", paths: [from, to], details: { files, recoverable: true, trash: true } };
  if (archived !== undefined) return { action: "file.archive", paths: [archived.from, archived.to], details: { files, recoverable: true } };
  return { action: "file.move", paths: [from, to], details: action === "restore" ? { files, restoredFromTrash: true } : { files } };
}

/**
 * Moves the object made, in the order it made them, and the audit line when a person asked for them (`asked`). What
 * names a path outside the object follows: the website's route index, the folders the workspace's settings name, and,
 * through the queue (`linkRepairs.ts`), links and members' pins and recents. A trash leaves links, settings and places
 * where they were, for Restore, so a restore (`trash` too) has none to follow either.
 */
export const tree = internalMutation({
  args: { workspaceId: v.id("workspaces"), moves: v.array(moveValidator), trash: v.boolean(), at: v.number(), asked: v.optional(askedValidator) },
  returns: v.null(),
  handler: async (ctx, { workspaceId, moves, trash, at, asked }) => {
    if (asked !== undefined && moves[0] !== undefined) {
      const actorUserId = ctx.db.normalizeId("users", asked.actorUserId) ?? undefined;
      await recordAudit(ctx, { workspaceId, actorUserId, ...movedLine(moves[0], asked) });
    }
    if (moves.length === 0) return null;
    await recordRouteChangeAtHandler(ctx, { workspaceId, paths: moves.flatMap(({ from, to }) => [from, to]), unsafe: true });
    if (trash) return null;
    for (const { from, to } of moves) await followFolderSettings(ctx, workspaceId, from, to);
    const seen = moves.filter(({ from, to }) => !isPlumbing(from) && !isPlumbing(to));
    // Only the links to what moved (`inbound`): more moves can land before the pass runs, and those mean the same then.
    await queueFileLinks(ctx, workspaceId, seen.map(linkPair), at, true);
    if (seen.length > 0) await ctx.scheduler.runAfter(0, internal.functions.linkRepairs.repairWorkspace, { workspaceId, moved: seen.map(({ from, to }) => ({ from, to })) });
    return null;
  },
});

/**
 * What the link queue is told of one move. A link that is a path is followed from the object's own log of moves, a
 * folder's notes included, so a folder names only its front note: that is what carries an `area:` line
 * (`apps/mcp/src/moves/areaLines.js`).
 */
const linkPair = ({ kind, from, to }: Move) => (kind === "folder" ? { from: `${from}/about.md`, to: `${to}/about.md` } : { from, to });
