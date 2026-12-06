/**
 * The identity line an MCP answer carries when the call will show in the app as its person, unbound, though the
 * connection is or may be a bot's (`activityBot.js` `unboundHint`; Seyi, 2026-12-05: "@seyi Read 30 notes" was a bot on
 * his grant). Only on calls that show in "agents active" (`AGENT_ACTIVITY_TOOLS`), only from the MCP entry point, never
 * from the console, and never when the call passed a mailbox. It never fails the call it rides on.
 *
 * Not on `fetch` (Steve Jobs, 2026-12-06, a one-hour test): fetch got about 2x slower at the median the hour #293
 * added this hint, and caching it per grant (#390, #405) did not bring it back. Fetch skips the bound-bot and bot-card
 * lookups; writes, moves, `read_note(s)` and mail keep the hint.
 */
import { withChaosLines } from "../chaos/report.js";
import { normalizePath } from "../notes/paths.js";
import { unboundHint } from "./activityBot.js";
import { activityHintOf } from "./activityHint.js";
import { AGENT_ACTIVITY_TOOLS } from "./agentActivity.js";
import { isConsoleActor } from "./presence.js";

/** The tools that never carry the hint, so never pay its lookups. */
export const IDENTITY_HINT_SKIPPED = new Set(["fetch"]);

/** The note a call is about, as far as its arguments say. */
function pathOf(name, args) {
  if (name === "read_notes") return normalizePath(Array.isArray(args?.paths) ? args.paths[0] : null) ?? null;
  return normalizePath(name === "fetch" ? args?.id : args?.path) ?? null;
}

export async function withIdentityHint(result, name, args, store) {
  if (!result || result.isError || !AGENT_ACTIVITY_TOOLS.has(name) || IDENTITY_HINT_SKIPPED.has(name) || isConsoleActor(store?.actor)) return result;
  if (typeof args?.mailbox === "string" && args.mailbox !== "") return result;
  // Mail signed as a bot already shows as that bot (`tools/notes/mail.js` hands `as` over).
  if (typeof activityHintOf(result)?.as === "string") return result;
  try {
    const line = await unboundHint(store, { path: pathOf(name, args) });
    return line ? withChaosLines(result, line) : result;
  } catch {
    return result;
  }
}
