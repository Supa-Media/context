"use strict";
/**
 * The product's usage counters, as one closed list for both sides: the gateway writes a counter only under a name here
 * (`apps/mcp/src/observability/callCounts.js`), and the control plane reads only these back
 * (`apps/convex/functions/lib/usage.ts`). A name that arrives as free text would be one a caller chooses.
 */

/** Which kind of agent a grant belongs to, read off its OAuth client's name, so no free-text name is ever stored. */
const CLIENT_FAMILIES = Object.freeze(["claude", "chatgpt", "codex", "gemini", "other"]);

/** Counted per workspace. */
const WORKSPACE_COUNTERS = Object.freeze(["mcp.tool_call", "mcp.session", "search.query", "note.write"]);

/** Counted per workspace and client family, as `<name>.<family>`. */
const FAMILY_COUNTERS = Object.freeze(["mcp.request_tokens", "mcp.response_tokens", "mcp.calls"]);

function clientFamily(clientName) {
  const name = typeof clientName === "string" ? clientName.toLowerCase() : "";
  // Codex before ChatGPT: both are OpenAI's, and Codex names itself.
  if (name.includes("codex")) return "codex";
  if (name.includes("chatgpt") || name.includes("openai")) return "chatgpt";
  if (name.includes("claude") || name.includes("anthropic")) return "claude";
  if (name.includes("gemini") || name.includes("google")) return "gemini";
  return "other";
}

module.exports = { CLIENT_FAMILIES, FAMILY_COUNTERS, WORKSPACE_COUNTERS, clientFamily };
