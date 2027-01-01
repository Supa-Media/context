import { DEFAULT_WEBSITE_ROOT } from "@context/shared";
import type { Id } from "../../_generated/dataModel";
import type { DatabaseReader } from "../../_generated/server";
import { liveRowsDoing } from "../../functions/lib/nodes/folderJobs";
import { nodeAt } from "../../functions/lib/nodes/paths";

/** The folder doing the website's job by Convex's rows: the live row whose job it is, unless a root folder is really called `website`. */
export async function siteRootOfRows(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<string> {
  const [held] = await liveRowsDoing(db, workspaceId, "website", 1);
  if (held === undefined || held.path === DEFAULT_WEBSITE_ROOT) return DEFAULT_WEBSITE_ROOT;
  const named = await nodeAt(db, workspaceId, DEFAULT_WEBSITE_ROOT);
  return named !== null && named.goneAt === undefined && named.kind === "folder" ? DEFAULT_WEBSITE_ROOT : held.path;
}
