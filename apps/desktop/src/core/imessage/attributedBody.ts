/**
 * Plain text out of `message.attributedBody`.
 *
 * Since macOS 13 most messages have no `text`, only an archived
 * `NSAttributedString` in Apple's old `streamtyped` form. In it a string is its
 * class name, `NSString`, a few bytes of class table, the type tag `+`, a
 * length and the UTF-8 bytes. The first string is the message; later ones name
 * its attributes.
 *
 * Anything that does not read exactly so is `null`, never a guess. This used to
 * look for a length anywhere after the name, took the tag itself for a
 * one-letter text, and read every such message as `+`. The Rust app reads the
 * same bytes the same way (`crates/messages/src/attributed_body.rs`).
 */

const CLASS = new TextEncoder().encode("NSString");
/** Ends the class table: a new C string of type `+`, an array of bytes with its length. */
const TAG = new Uint8Array([0x84, 0x01, 0x2b]);
/** How far past the name the tag may be. */
const TABLE = 16;

const DECODER = new TextDecoder("utf-8", { fatal: true });

function indexOfBytes(within: Uint8Array, what: Uint8Array): number {
  for (let at = 0; at + what.length <= within.length; at += 1) {
    if (what.every((byte, offset) => within[at + offset] === byte)) return at;
  }
  return -1;
}

/** The length at the start of `bytes`, and where the string after it begins: one byte, or a marker and a little-endian integer. */
function readLength(bytes: Uint8Array): { length: number; from: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const first = bytes[0];
  if (first === undefined) return null;
  if (first < 0x80) return { length: first, from: 1 };
  if (first === 0x81 && bytes.length >= 3) return { length: view.getUint16(1, true), from: 3 };
  if (first === 0x82 && bytes.length >= 5) return { length: view.getUint32(1, true), from: 5 };
  return null;
}

/**
 * The words of an archived `NSAttributedString`, or `null` when there are none.
 *
 * @param bytes The raw bytes of `message.attributedBody` — decode `hex(...)`
 *   before calling this; see `attributedBodyFromHex`.
 */
export function extractAttributedBodyText(bytes: Uint8Array): string | null {
  const name = indexOfBytes(bytes, CLASS);
  if (name === -1) return null;
  const afterName = bytes.subarray(name + CLASS.length);
  const tag = indexOfBytes(afterName.subarray(0, TABLE), TAG);
  if (tag === -1) return null;
  const rest = afterName.subarray(tag + TAG.length);
  const read = readLength(rest);
  if (read === null || read.from + read.length > rest.length) return null;
  try {
    // U+FFFC stands where a picture is, and is not a word.
    const text = DECODER.decode(rest.subarray(read.from, read.from + read.length));
    return text.replaceAll("\uFFFC", "").trim() || null;
  } catch {
    return null;
  }
}

/** `hex(attributedBody)` from the query, decoded to bytes and run through `extractAttributedBodyText`. */
export function attributedBodyFromHex(hex: unknown): string | null {
  if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return extractAttributedBodyText(bytes);
}
