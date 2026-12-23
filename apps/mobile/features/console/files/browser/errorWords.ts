/**
 * What a thrown thing may say to the person looking at the screen.
 *
 * Never the runtime's own text: a query name and a request id, a type error, "Failed to fetch" or a status number tell
 * a reader nothing (Dev, 2026-12-22). Two things may be shown: the sentence the server wrote for people (a shaped
 * `ConvexError`), and a sentence this app threw itself. Anything else is the caller's `fallback`.
 */

/** Marks of text a runtime, a proxy or Convex wrote, rather than a sentence of ours. */
const RAW =
  /\[CONVEX|\[Request ID|Server Error|\bUncaught\b|Called by client|\bat \S+ \(|\n|https?:\/\/|failed to fetch|load failed|networkerror|network request failed|fetch failed|is not a function|is not defined|cannot read propert|undefined|\bnull\b|\[object |unexpected (token|end)|^\s*[[{<]|^\W*\d{3}\b/i;

/** Error kinds the runtime throws, whatever their message says. */
const RUNTIME = new Set(["TypeError", "ReferenceError", "SyntaxError", "RangeError", "URIError", "EvalError", "AggregateError"]);

function readable(text: unknown): text is string {
  // A sentence has a space in it: this keeps out codes, and `RAW` keeps out the rest.
  return typeof text === "string" && text.trim() !== "" && /\s/.test(text.trim()) && !RAW.test(text);
}

export function errorWords(error: unknown, fallback: string): string {
  const data = (error as { data?: unknown } | null | undefined)?.data;
  if (data !== undefined) {
    const said = (data as { message?: unknown } | null)?.message;
    return readable(said) ? said : fallback;
  }
  if (!(error instanceof Error) || RUNTIME.has(error.name) || (typeof DOMException !== "undefined" && error instanceof DOMException)) return fallback;
  return readable(error.message) ? error.message : fallback;
}
