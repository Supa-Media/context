/**
 * Which files carry their own visibility, and the activity line a tier change records. The change itself is made in the
 * workspace's object, asked by the app through the gateway (`apps/mcp/src/workspaceStore/accessWrite.js`).
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { takesExactOverride } from "@context/shared/src/fileKinds.cjs";

/**
 * The person's own chat with Tex as one read-only file (Tex's `gateway/agent/historyFile.js` `HISTORY_PATH`). The one
 * file that is not Markdown and still carries its own visibility (owner, 2026-11-04: "i don't want to give you private
 * access to everything, just this file, team access to this file should be enough"): the owner may share their chat
 * with a team-tier connection without opening the rest of `tex/`. A group chat's history file is not this path: its
 * home is sealed to the chat's people (`chat-homes.md`), so it never takes a visibility of its own.
 */
export const PERSONAL_HISTORY_FILE = "tex/history.ledger.json";

/** Whether this path may carry its own visibility as a note: Markdown, a sheet (`.csv`), or the person's own history file. */
export function takesOwnVisibility(path: string): boolean {
  return takesExactOverride(path) || path === PERSONAL_HISTORY_FILE;
}

/**
 * The activity line a tier change records on its path. `visibility.note` and `visibility.folder` only; a group
 * records no line. `teamVisible` is the rows' answer for the paths.
 */
export async function recordRowsVisibilityLine(
  ctx: ActionCtx,
  line: {
    workspaceId: Id<"workspaces">;
    action: "visibility.note" | "visibility.folder";
    path: string;
    to: string;
    teamVisible: boolean;
    actorName?: string | null;
  },
): Promise<void> {
  await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: line.workspaceId,
    scope: "private",
    ...(line.actorName === undefined ? {} : { actorName: line.actorName }),
    operation: {
      kind: "visibilityLine",
      action: line.action,
      path: line.path,
      to: line.to,
      teamVisible: line.teamVisible,
    },
  });
}
