/**
 * Which MCP calls leave the gateway for an outside service (a connector): Gmail, Calendar, Slack, Google Chat, an API
 * key from the vault, an app the person connected, a forward rule. Their success is what the "Call success" sheet counts,
 * so the entry point (`mcpEntryPoint.js`) writes one `connector:<action>` point per such request, with its outcome and
 * one fixed cause code. It never carries a message, an error's words, a path or an address: a tool's answer is read
 * for two booleans only (`isError`, `held`), never its text.
 *
 * `notify` is Tex texting the person itself, not an outside service, so it is not counted; nor is `answer_report`,
 * Tex texting a reporter at their check-in. `vault_list` is `send.api`'s
 * old tool name and only lists the vault, so a call to it is not clearly outbound and is not counted either.
 */

import { ACTIONS } from "../tools/v2/actions.js";

/** `send` actions that do not reach an outside service. */
const NOT_CONNECTORS = new Set(["notify", "answer_report"]);
/** Legacy tool names that are not clearly outbound (`send.api` also just lists the vault). */
const NOT_CONNECTOR_TOOLS = new Set(["vault_list"]);
const CALL_PREFIX = "tools/call:";

/** The call names (without `tools/call:`) of every connector, each mapped to its canonical `send:<action>`. */
export const CONNECTOR_CALLS = Object.freeze(buildCatalog());

/** The causes a connector point can carry, in blob 7: "" is ok; the rest are the fixed codes, never words. */
export const CONNECTOR_CAUSES = Object.freeze(["", "held", "refused", "thrown", "5xx"]);

/**
 * The canonical connector (`send:email`) for a call as `mcpEntryPoint.js` holds it (`tools/call:send:email`,
 * `tools/call:send_email`), or null for any other call. Exact catalog hits only, never a prefix.
 */
export function connectorOf(call) {
  if (typeof call !== "string" || !call.startsWith(CALL_PREFIX)) return null;
  const name = call.slice(CALL_PREFIX.length);
  return Object.hasOwn(CONNECTOR_CALLS, name) ? CONNECTOR_CALLS[name] : null;
}

/**
 * The cause of a connector call's tool result: "" when it did its job, "held" when it waits for the person's yes (not a
 * failure), otherwise "refused". Reads only the booleans `isError` and `held`, never the text.
 */
export function connectorResultCause(result) {
  if (!result || typeof result !== "object") return "refused";
  if (result.isError !== true) return "";
  if (result.held === true) return "held";
  return "refused";
}

function buildCatalog() {
  const catalog = {};
  for (const [action, { tool }] of Object.entries(ACTIONS.send)) {
    if (NOT_CONNECTORS.has(action)) continue;
    const canonical = `send:${action}`;
    catalog[canonical] = canonical;
    if (!NOT_CONNECTOR_TOOLS.has(tool)) catalog[tool] = canonical;
  }
  return catalog;
}
