/**
 * `manage area { run_routine: "<routine path>" }`: the area panel's Run now, through the MCP door (Dev2, 2026-12-16:
 * "anything should be able to be done through the MCP"). The same object call as the app's `/files/area-routines`
 * `run` (`http/areaRoutinesRoute.js`): one routine sent to its bot out of turn, as its clock would send it, at this
 * connection's own clearance and never past a cap. Only a connection that may write here, as in the app; a bot's
 * helper asks its bot (`botHelpers.js`).
 */

import { hasScope, SCOPE_WRITE } from "../../session.js";
import { toolError, toolText } from "../results.js";

export async function toolRunRoutine(store, raw, session) {
  const path = typeof raw === "string" ? raw.trim() : "";
  if (path === "" || path.length > 512) return toolError('invalid: run_routine takes the routine note\'s path, like "areas/finance/routines/weekly-close.md".');
  if (!session || !hasScope(session, SCOPE_WRITE)) return toolError("refused: only a connection that may change this workspace runs a routine now.");
  if (typeof store?.objectBots?.runNow !== "function") return toolError("not done: this workspace's routines aren't in its own store yet.");
  const ran = await store.objectBots.runNow(path);
  if (ran === undefined) return toolError("not done: the workspace couldn't be reached. Try again in a moment.");
  if (ran === null) return toolError(`no routine at ${path} that this connection can read.`);
  return toolText(`- ran ${path} now: ${typeof ran === "string" ? ran : JSON.stringify(ran)}. Read how it went with orient { area }.`);
}
