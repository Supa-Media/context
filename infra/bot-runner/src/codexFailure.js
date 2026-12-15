// Serialized into the box. Never pass through provider text, URLs or tool data.
export function codexFailure(message) {
  const text = typeof message === "string" ? message : "";
  const status = text.match(/(?:(?:status(?: code)?|api error)[: ]+|HTTP(?:\/\d(?:\.\d)?)?\s+)([45]\d\d)\b/i)?.[1];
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
  if (/encrypt|decrypt|could not be verified/i.test(text)) return "encrypted";
  if (/budget|spend.limit|usage.not.included|upgrade to/i.test(text)) return "budget";
  if (/limit reached|thread limit|maximum.*agents/i.test(text)) return "threads";
  if (/length|too long|too large|size limit|too many|exceeds|shorter|reduce the|maximum allowed/i.test(text)) return "length";
  if (/incomplete response|max.output.tokens/i.test(text)) return "incomplete";
  if (/overload|capacity|high demand|temporar|try again|server|processing your request/i.test(text)) return "server";
  if (/tool.call|function.call|call.id|tool.output|tool.use|duplicate tool/i.test(text)) return "tool";
  if (/permission|access denied|forbidden|not allowed/i.test(text)) return "permission";
  if (/invalid|missing|required|unsupported|not supported|unexpected|malformed|must be|expected|only supported|duplicate|schema/i.test(text)) return "invalid";
  if (/abort|interrupt|cancel/i.test(text)) return "aborted";
  if (/agent loop|internal error|panic|fatal error/i.test(text)) return "internal";
  if (/sandbox|file|process|directory|disk|memory|resource/i.test(text)) return "local";
  if (/retry|retries|reconnect/i.test(text)) return "retry";
  if (/^turn failed[.]?$/i.test(text)) return "unspecified";
  return text ? "other" : "empty";
}

const failures = new Map([
  ["encrypted", "Codex reported an encrypted content verification problem."],
  ["budget", "Codex reported a plan or budget limit."],
  ["threads", "Codex reported a thread or agent limit."],
  ["length", "Codex reported an input or size constraint."],
  ["incomplete", "Codex returned an incomplete response."],
  ["tool", "Codex reported a tool call or tool result problem."],
  ["permission", "Codex reported a permission problem."],
  ["invalid", "Codex reported a request validation problem."],
  ["aborted", "The Codex turn was interrupted."],
  ["internal", "Codex reported an internal failure."],
  ["local", "Codex reported a runtime or file error."],
  ["retry", "Codex could not complete a retry."],
  ["unspecified", "Codex ended the turn without a specific reason."],
  ["empty", "Codex returned no failure details."],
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
