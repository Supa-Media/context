/**
 * What a thrown thing may say to the person looking at the screen.
 *
 * Never the runtime's own text: a query name and a request id, a type error, "Failed to fetch" or a status number tell
 * a reader nothing (Dev, 2026-12-22). Two things may be shown: the sentence the server wrote for people (a shaped
 * `ConvexError`), and a sentence this app threw itself. Anything else is the caller's `fallback`.
 */

/**
 * Marks of text a runtime, a proxy or Convex wrote, rather than a sentence of ours. The runtime's own error kinds
 * (`TypeError`, `DOMException`) are refused by their class below, so this only names what arrives as a plain `Error`.
 */
const RAW =
  /[[{<\n]|server error|uncaught|called by|https?:|failed to fetch|load failed|(request|fetch) failed|networkerror|is not (a f|def)|cannot read|undefined|\bnull\b|unexpected (token|end)|^\W*\d{3}\b/i;

/** Error kinds the runtime throws, whatever their message says. */
const RUNTIME = /^(Type|Reference|Syntax|Range|URI|Eval|Aggregate)Error$/;

function readable(text: unknown): text is string {
  // A sentence has a space in it: this keeps out codes, and `RAW` keeps out the rest.
  return typeof text === "string" && /\S\s+\S/.test(text) && !RAW.test(text);
}

export function errorWords(error: unknown, fallback: string): string {
  const data = (error as { data?: unknown } | null | undefined)?.data;
  if (data !== undefined) {
    const said = (data as { message?: unknown } | null)?.message;
    return readable(said) ? said : fallback;
  }
  if (!(error instanceof Error) || RUNTIME.test(error.name) || (typeof DOMException !== "undefined" && error instanceof DOMException)) return fallback;
  return readable(error.message) ? error.message : fallback;
}
