/**
 * The model's token usage from a `stream-json` output: the final result row's, or, when the run was stopped before it
 * wrote one (exit 124 or 137 at the 2-hour stop), the sum of every assistant message's usage, each message counted once
 * by its id with its last row winning (a message's rows repeat its usage as it streams). Without this a stopped run was
 * charged $0 (Workhorse, 2026-12-19). Self-contained: `resultCommand` runs it inside the box by its source text.
 */
export function streamUsage(final, events) {
  if (final && final.usage && typeof final.usage === "object") return final.usage;
  const messages = new Map();
  for (const row of Array.isArray(events) ? events : []) {
    const message = row && row.type === "assistant" && row.message && typeof row.message === "object" ? row.message : null;
    if (!message || !message.usage || typeof message.usage !== "object") continue;
    messages.set(typeof message.id === "string" ? message.id : "row-" + messages.size, message.usage);
  }
  const usage = {};
  for (const each of messages.values()) {
    for (const key of ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]) {
      const count = Number(each[key]);
      if (Number.isSafeInteger(count) && count > 0) usage[key] = (usage[key] || 0) + count;
    }
  }
  return usage;
}
