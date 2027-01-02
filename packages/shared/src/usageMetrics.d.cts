export const CLIENT_FAMILIES: readonly ["claude", "chatgpt", "codex", "gemini", "other"];
export type ClientFamily = (typeof CLIENT_FAMILIES)[number];
export const WORKSPACE_COUNTERS: readonly ["mcp.tool_call", "mcp.session", "search.query", "note.write"];
export const FAMILY_COUNTERS: readonly ["mcp.request_tokens", "mcp.response_tokens", "mcp.calls"];
export const USAGE_COLUMNS: readonly ["mcp.tool_call", "mcp.session", "search.query", "note.write", "mcp.request_tokens", "mcp.response_tokens", "mcp.calls"];
export function clientFamily(clientName: string | undefined | null): ClientFamily;
