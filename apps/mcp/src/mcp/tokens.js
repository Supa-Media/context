/**
 * Counting tokens in what crosses the MCP boundary: an estimate, 4 UTF-8 bytes
 * per token, labelled `estimated` on every row.
 *
 * Exact counting with `js-tiktoken` (`o200k_base`) was dropped on 2026-12-05:
 * building its encoder took about 90 MB of heap at the peak and kept about
 * 68 MB for the isolate's life, more than half of a Worker's 128 MB, in every
 * isolate that served one tool call. Isolates were dying at the limit and taking
 * the writes in flight with them (`projects/context-mcp-memory`;
 * `docs/decisions/observability/token-usage.md`).
 */

const encoder = new TextEncoder();

export function estimateTokens(bytes) {
  return Math.ceil(bytes / 4);
}

/**
 * Tokens in `text`, and how they were counted.
 *
 * @returns {Promise<{count: number, method: "estimated"}>}
 */
export async function countTokens(text) {
  if (typeof text !== "string" || text.length === 0) return { count: 0, method: "estimated" };
  return { count: estimateTokens(encoder.encode(text).length), method: "estimated" };
}

/** What an agent wrote to make the call: the tool's name and its arguments. */
export function requestText(params) {
  try {
    return JSON.stringify({ name: params?.name ?? "", arguments: params?.arguments ?? {} });
  } catch {
    return "";
  }
}

/**
 * What the agent reads back: the text of each content block and any structured
 * content, without the JSON-RPC envelope. Images are counted, not tokenized:
 * models charge for them by size, and base64 through a text tokenizer is noise.
 */
export function responseParts(result) {
  const texts = [];
  let images = 0;
  for (const block of Array.isArray(result?.content) ? result.content : []) {
    if (block?.type === "text" && typeof block.text === "string") texts.push(block.text);
    else if (block?.type === "image") images += 1;
    else if (block?.type === "resource" && typeof block.resource?.text === "string") {
      texts.push(block.resource.text);
    }
  }
  if (result?.structuredContent !== undefined) {
    try {
      texts.push(JSON.stringify(result.structuredContent));
    } catch {
      // Unserializable structured content never reached the client either.
    }
  }
  return { text: texts.join("\n"), images };
}
