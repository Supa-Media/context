// Serialized into the box. Never pass through provider text, URLs or tool data.
export function codexFailure(message) {
  const text = typeof message === "string" ? message : "";
  const status = text.match(/(?:status(?: code)?[: ]+|HTTP(?:\/\d(?:\.\d)?)?\s+)([45]\d\d)\b/i)?.[1];
  const stage = /compact/i.test(text) ? "compact" : "request";
  if (status) return stage + "-" + status;
  if (/context.length|context.window|too many tokens|input.too.long|maximum context/i.test(text)) return "context";
  if (/usage.limit|quota|credits|plan limit/i.test(text)) return "quota";
  if (/rate.limit|too many requests/i.test(text)) return "rate";
  if (/expired token|token expired|unauthorized|invalid.*token|authentication/i.test(text)) return "auth";
  if (/mcp.*(startup|start|connect|initializ)/i.test(text)) return "mcp";
  if (/payload too large|request too large|body too large/i.test(text)) return "size";
  if (/compact/i.test(text)) return "compact";
  if (/timed? out|timeout/i.test(text)) return "timeout";
  if (/disconnect|stream|connection|sending request|network/i.test(text)) return "stream";
  if (/invalid.request|invalid.input|invalid.prompt/i.test(text)) return "input";
  if (/overloaded|server.error/i.test(text)) return "server";
  if (/policy|safety/i.test(text)) return "policy";
  return "other";
}

const failures = new Map([
  ["context", "The Codex input exceeded the model context window."],
  ["quota", "Codex reported a usage limit. Check the ChatGPT plan."],
  ["rate", "Codex reported a rate limit."],
  ["auth", "Codex reported an authentication error. Check the ChatGPT connection."],
  ["mcp", "Codex could not start its MCP connection."],
  ["size", "The Codex request was too large."],
  ["compact", "Codex could not compact the conversation."],
  ["timeout", "The Codex request timed out."],
  ["stream", "The Codex connection was interrupted before the turn finished."],
  ["input", "Codex rejected the request input."],
  ["server", "Codex reported a server error."],
  ["policy", "Codex reported a policy restriction."],
]);

export function codexFailureWords(code) {
  const match = typeof code === "string" && /^(compact|request)-([45]\d\d)$/.exec(code);
  if (match) return "The Codex " + (match[1] === "compact" ? "compaction " : "") + "request failed (HTTP " + match[2] + ").";
  return failures.get(code) ?? "The Codex turn failed. Check the latest session for unfinished work.";
}
