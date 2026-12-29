/**
 * The identity line an MCP answer carries when the call will show in the app as its person, unbound, though the
 * connection is or may be a bot's (`activityBot.js` `unboundHint`; Seyi, 2026-12-05: "@seyi Read 30 notes" was a bot on
 * his grant). Only on calls that show in "agents active" (`AGENT_ACTIVITY_TOOLS`), only from the MCP entry point, never
 * from the console, and never when the call passed a mailbox. It never fails the call it rides on.
 */
import { withChaosLines } from "../chaos/report.js";
import { normalizePath } from "../notes/paths.js";
import { unboundHint } from "./activityBot.js";
import { activityHintOf } from "./activityHint.js";
import { AGENT_ACTIVITY_TOOLS } from "./agentActivity.js";
import { isConsoleActor } from "./presence.js";
import { addDisplayLine } from "../tools/notes/structuredRead.js";

/** The note a call is about, as far as its arguments say. */
function pathOf(name, args) {
  if (name === "read_notes") return normalizePath(Array.isArray(args?.paths) ? args.paths[0] : null) ?? null;
  return normalizePath(name === "fetch" ? args?.id : args?.path) ?? null;
}

export async function withIdentityHint(result, name, args, store) {
  if (!result || result.isError || !AGENT_ACTIVITY_TOOLS.has(name) || isConsoleActor(store?.actor)) return result;
  if (typeof args?.mailbox === "string" && args.mailbox !== "") return result;
  // Mail signed as a bot already shows as that bot (`tools/notes/mail.js` hands `as` over).
  if (typeof activityHintOf(result)?.as === "string") return result;
  try {
    const line = await unboundHint(store, { path: pathOf(name, args) });
    if (!line) return result;
    const next = withChaosLines(result, line);
    addDisplayLine(next, "identity_hint", line);
    return next;
  } catch {
    return result;
  }
}
