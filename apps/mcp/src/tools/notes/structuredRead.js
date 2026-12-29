/**
 * Opt-in structured note reads (SUPA-511): keep the note body separate from every display line the answer carries.
 *
 * The plain answer mixes the header lines (`etag`, `path`, `visibility`, dates, notices, embeds, parts), the note
 * text, and display lines appended after it (routine brief, mail footer, identity hint, waiting line). A caller that
 * writes the whole answer back risks duplicating those lines or cutting the note. `structured: true` instead returns
 * one JSON object: `metadata` (the final header fields, read from the plain header only), `body` (the note text
 * shown, byte-for-byte stored text for a whole read), `partial` (true for part or capped reads), and `display` (the
 * lines appended after the body). Default output is unchanged, and a refusal is never wrapped.
 *
 * The metadata travels on the result as a hidden symbol from `toolReadNote` through every wrapper: mutations to the
 * same object are visible everywhere, and wrappers that rebuild the result call `inheritReadMeta`.
 */

export const STRUCTURED_FETCH_FLAG = "mcp.fetch-structured-body";

/** The hidden accumulator every read result carries; non-enumerable, so existing result shapes are unchanged. */
const READ_META = Symbol("context.readMeta");

/** Attach the read's structured accumulator to its result. */
export function attachReadMeta(result, meta) {
  if (!result || typeof result !== "object") return result;
  Object.defineProperty(result, READ_META, { value: meta, enumerable: false, configurable: true, writable: true });
  return result;
}

/** The read's structured accumulator, or null for a result that is not a successful note read. */
export function readMetaOf(result) {
  return result && typeof result === "object" ? result[READ_META] ?? null : null;
}

/** Carry the accumulator from a result a wrapper rebuilt (`{ ...result, content }`) onto the new one. */
export function inheritReadMeta(from, to) {
  const meta = readMetaOf(from);
  if (meta && to && typeof to === "object") {
    Object.defineProperty(to, READ_META, { value: meta, enumerable: false, configurable: true, writable: true });
  }
  return to;
}

/** Record one display line appended after the body (`mail_footer`, `identity_hint`, `waiting_line`, `routine_brief`, ...). */
export function addDisplayLine(result, kind, text) {
  const meta = readMetaOf(result);
  if (meta && typeof text === "string" && text.trim() !== "") {
    meta.display = meta.display && typeof meta.display === "object" ? meta.display : {};
    meta.display[kind] = text;
  }
  return result;
}

/** Mark a result as a part cut (section, lines, outline, capped fetch) and record the note text it shows. */
export function markPartialRead(result, { body, outline, guidance }) {
  const meta = readMetaOf(result);
  if (!meta) return result;
  meta.partial = true;
  if (typeof body === "string") meta.body = body;
  if (typeof outline === "string" && outline !== "") addDisplayLine(result, "outline", outline);
  if (typeof guidance === "string" && guidance !== "") addDisplayLine(result, "guidance", guidance);
  return result;
}

/**
 * The final header's fields as an object, same keys and values. Continuation lines (a mock's pin lines) belong to the
 * previous field; a repeated key becomes a list in order. Read from the final plain header text only, never the body.
 */
export function headerFields(header) {
  const fields = {};
  let last = null;
  for (const line of String(header ?? "").split("\n")) {
    const match = /^([^:\s][^:]*):(?: (.*))?$/.exec(line);
    if (match) {
      const key = match[1];
      const value = match[2] ?? "";
      last = key;
      if (Object.hasOwn(fields, key)) {
        fields[key] = Array.isArray(fields[key]) ? [...fields[key], value] : [fields[key], value];
      } else {
        fields[key] = value;
      }
    } else if (last !== null) {
      const held = fields[last];
      if (Array.isArray(held)) held[held.length - 1] = `${held[held.length - 1]}\n${line}`;
      else fields[last] = `${held}\n${line}`;
    }
  }
  return fields;
}

/** The structured JSON answer for a successful note read, or the result unchanged when it has no accumulator. */
export function structuredReadResult(result) {
  const meta = readMetaOf(result);
  if (!meta || result?.isError === true || !Array.isArray(result.content)) return result;
  const first = result.content[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return result;
  const text = first.text;
  const cut = text.indexOf("\n\n");
  const metadata = headerFields(cut === -1 ? text : text.slice(0, cut));
  const payload = { metadata, body: typeof meta.body === "string" ? meta.body : "", partial: meta.partial === true };
  const display = {};
  for (const [kind, value] of Object.entries(meta.display ?? {})) {
    if (typeof value === "string" && value !== "") display[kind] = value;
  }
  if (Object.keys(display).length > 0) payload.display = display;
  const answer = {
    ...result,
    content: [{ ...first, text: JSON.stringify(payload) }, ...result.content.slice(1)],
    structuredContent: payload,
  };
  return inheritReadMeta(result, answer);
}
