/**
 * `manage area { run_routine: "<routine path>" }`: the area panel's Run now, through the MCP door (Dev2, 2026-12-16:
 * "anything should be able to be done through the MCP"). The same object call as the app's `/files/area-routines`
 * `run` (`http/areaRoutinesRoute.js`): one routine sent to its bot out of turn, as its clock would send it, at this
 * connection's own clearance and never past a cap. Only a connection that may write here, as in the app; a bot's
 * helper asks its bot (`botHelpers.js`).
 */

import { hasScope, SCOPE_WRITE } from "../../session.js";
import { toolError, toolText } from "../results.js";

/** Why nothing was sent, by the outcome `runNow` gave (`workspaceStore/areaRoutines.js`). */
const NOT_SENT = Object.freeze({
  held: "its bot's share there is spent",
  recent: "it was already sent less than a minute ago",
  no_bot: "no bot here takes this area's routines",
  failed: "the send to its bot failed",
});

/** Only `sent` is a start: any other outcome is said as one that didn't, so nobody is told a routine ran when it didn't. */
export async function toolRunRoutine(store, raw, session) {
  const path = typeof raw === "string" ? raw.trim() : "";
  if (path === "" || path.length > 512) return toolError('invalid: run_routine takes the routine note\'s path, like "areas/finance/routines/weekly-close.md".');
  if (!session || !hasScope(session, SCOPE_WRITE)) return toolError("refused: only a connection that may change this workspace runs a routine now.");
  if (typeof store?.objectBots?.runNow !== "function") return toolError("not done: this workspace's routines aren't in its own store yet.");
  const ran = await store.objectBots.runNow(path);
  if (ran === undefined) return toolError("not done: the workspace couldn't be reached. Try again in a moment.");
  if (ran === null) return toolError(`no routine at ${path} that this connection can read.`);
  if (ran === "sent") return toolText(`- sent ${path} to its bot now. Read how it went with orient { area }.`);
  const outcome = typeof ran === "string" ? ran : JSON.stringify(ran);
  const why = Object.hasOwn(NOT_SENT, outcome) ? ` (${NOT_SENT[outcome]})` : "";
  return toolText(`- not started: ${path} was not sent to its bot now: ${outcome}${why}.`);
}
