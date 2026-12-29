/** One move per personal workspace, using the same tree as the editor. Never merge a folder or copy its notes. */
import type { Id } from "../../../_generated/dataModel";
import type { DatabaseReader } from "../../../_generated/server";
import { MEETINGS_FOLDER } from "../../../../../packages/meetings/src/paths.js";
import type { FolderNumbersCounts, FolderNumbersPlan } from "./folderNumbers";
import { folderJobsOf } from "./folderJobs";
import { liveNodeAt } from "./paths";
import type { WorkspaceObjectClient } from "../workspaceObjects/door";

export async function planMeetings(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<FolderNumbersPlan> {
  const empty = { renames: [], twins: [] };
  const workspace = await db.get(workspaceId);
  if (workspace?.kind !== "personal" || workspace.meetingsFolder !== undefined) return empty;
  const { jobs, roots } = await folderJobsOf(db, workspaceId);
  if (!jobs.inbox) return empty;
  const from = `${jobs.inbox}/meetings`;
  const source = await liveNodeAt(db, workspaceId, from);
  if (source?.kind !== "folder" || (source.role !== undefined && source.role !== "meetings")) return empty;
  if (roots.some((name) => name.toLowerCase() === MEETINGS_FOLDER)) return { renames: [], twins: [from] };
  if (jobs.meetings !== null && jobs.meetings !== from) return empty;
  return { renames: [{ from, to: MEETINGS_FOLDER }], twins: [] };
}

/** The workspace object holds the authoritative tree. Check its jobs again inside the move transaction. */
export async function migrateMeetingsInObject(
  client: Pick<WorkspaceObjectClient, "factRows" | "write"> | null,
  dryRun: boolean,
): Promise<FolderNumbersCounts> {
  const counts: FolderNumbersCounts = { renamed: 0, wouldRename: 0, twins: 0, refused: {} };
  const answer = await client?.factRows({ ask: "jobs" }) as { served?: boolean; jobs?: { inbox: string | null; meetings: string | null } } | null;
  if (!client || !answer?.served || !answer.jobs) throw new Error("Workspace folders unavailable");
  const { inbox, meetings } = answer.jobs;
  if (!inbox || (meetings !== null && meetings !== `${inbox}/meetings`)) return counts;
  const moved = await client.write.move({
    from: `${inbox}/meetings`, to: MEETINGS_FOLDER, scope: "private", meetingsMigration: dryRun ? "preview" : "apply",
  }) as { ok?: boolean; code?: string } | null;
  if (moved?.ok) counts.renamed = 1;
  else if (moved?.code === "WOULD_MOVE") counts.wouldRename = 1;
  else if (moved?.code === "TAKEN") counts.twins = 1;
  else if (moved?.code !== "NOT_FOUND") counts.refused[moved?.code ?? "FAILED"] = 1;
  return counts;
}
