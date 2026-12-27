/**
 * What Codex says it used, as this runner counts it. Codex 0.177.4 differs from Claude Code in two ways, both seen on
 * the real program (2026-12-27): its input count includes the cached part, and a resumed session's `turn.completed`
 * has the total of every turn so far, not of this one. Counted as they came, 47 runs on Dec 26 logged 10 billion tokens.
 * Nothing here reads a file: `scripts.js` runs in the Worker and sends `codexTokens` into the box by its source text, so
 * that one names nothing outside itself.
 */

const FIELDS = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];

/** Codex's counts under Claude Code's names, with the cached and written parts taken out of the input. */
export function codexTokens(counts) {
  const n = (key) => Math.max(0, Number(counts?.[key]) || 0);
  const cached = n("cached_input_tokens"), written = n("cache_write_input_tokens");
  return { input_tokens: Math.max(0, n("input_tokens") - cached - written), output_tokens: n("output_tokens"), cache_creation_input_tokens: written, cache_read_input_tokens: cached };
}

/** What was used between two of a session's totals. A total smaller than the one before it is a new count. */
export function usedSince(total, before) {
  const same = before && FIELDS.every((key) => total[key] >= (Number(before[key]) || 0));
  return Object.fromEntries(FIELDS.map((key) => [key, total[key] - (same ? Number(before[key]) || 0 : 0)]));
}

/** A session's `{total_token_usage, last_token_usage}` from the text of its saved file, or null: a turn's own events have only the total. */
export function sessionCounts(text) {
  let info = null;
  for (const line of text.split("\n")) {
    if (!line.includes('"token_count"')) continue;
    try { info = JSON.parse(line).payload?.info ?? info; } catch { /* a line cut short */ }
  }
  return info;
}
