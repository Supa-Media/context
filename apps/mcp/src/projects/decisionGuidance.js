// Keep the same bounded quotation across console, MCP and runner work lists.
export function guidanceQuote(text) {
  const limit = 1200;
  return text.length > limit ? text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…" : text;
}
