/**
 * The words of a text, out of `message.attributedBody`.
 *
 * `archived` writes the bytes macOS writes: the class table, the type tag `+`,
 * the length and the UTF-8 bytes, then the attributes after them. The Rust
 * app's Mac test (`crates/messages/src/attributed_body.rs`) makes the same
 * bytes with Apple's own archiver. The fixture here used to leave the tag out,
 * which is how every such text came to be backed up as "+" with these passing.
 *
 * ## Sabotage record
 *
 * Run as a temporary local edit and reverted:
 *
 *   a missing tag read as "+" rather than nothing        2
 *   a two-byte length read the other way round           2
 *   a length past the end not refused                    1
 */

import { attributedBodyFromHex, extractAttributedBodyText } from "../src/core/imessage/attributedBody.ts";
import { recordsFromRows } from "../src/core/messages/records.ts";

const raw = (text) => Buffer.from(text, "latin1");
const BEFORE = raw(
  "\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSObject\x00\x85\x92\x84\x84\x84\x08NSString\x01\x94\x84\x01+",
);
const AFTER = raw(
  "\x86\x84\x02iI\x01\x05\x92\x84\x84\x84\x0cNSDictionary\x00\x94\x84\x01i\x01\x92\x84\x96\x96\x1d__kIMMessagePartAttributeName\x86",
);

function lengthOf(bytes) {
  if (bytes < 0x80) return Buffer.from([bytes]);
  const out = Buffer.alloc(bytes < 0x10000 ? 3 : 5);
  out[0] = bytes < 0x10000 ? 0x81 : 0x82;
  if (bytes < 0x10000) out.writeUInt16LE(bytes, 1);
  else out.writeUInt32LE(bytes, 1);
  return out;
}

function archived(text) {
  const body = Buffer.from(text, "utf8");
  return Buffer.concat([BEFORE, lengthOf(body.length), body, AFTER]);
}

export function runImessageAttributedBodyChecks(check) {
  const texts = {
    "a short text": "Hello",
    "a text of several lines": "two\nlines",
    "accents and emoji": "caf\u00e9 \u2615 \u{1f44b}",
    "a text that really is a plus": "+",
    "a text that says NSString": "a NSString in the words",
    "a text of 127 bytes": "x".repeat(127),
    "a text of 128 bytes": "x".repeat(128),
    "a text too long for one byte": "a longer message body ".repeat(40).trim(),
    "a text too long for two": "x".repeat(70_000),
  };
  for (const [name, text] of Object.entries(texts)) {
    check(`attributedBody: ${name} is read whole`, extractAttributedBodyText(archived(text)) === text);
  }

  check("attributedBody: a picture's placeholder is not a word", extractAttributedBodyText(archived("\uFFFC")) === null);
  check("attributedBody: the words beside a picture are kept", extractAttributedBodyText(archived("\uFFFCLook at this")) === "Look at this");
  check("attributedBody: only spaces is no text", extractAttributedBodyText(archived("   ")) === null);

  const whole = archived("Hello there");
  const ends = whole.indexOf("Hello there") + "Hello there".length;
  let guessed = 0;
  for (let cut = 0; cut < ends; cut += 1) if (extractAttributedBodyText(whole.subarray(0, cut)) !== null) guessed += 1;
  check("ATTRIBUTEDBODY: A CUT-OFF BLOB IS NOTHING, never part of a text or a guess", guessed === 0);

  const notText = Buffer.from(whole);
  notText[whole.indexOf("Hello")] = 0xff;
  const endless = Buffer.concat([BEFORE, Buffer.from([0x82, 0xff, 0xff, 0xff, 0xff]), raw("Hello"), AFTER]);
  check("attributedBody: bytes that are not text are nothing", extractAttributedBodyText(notText) === null);
  check("attributedBody: a length past the end is nothing", extractAttributedBodyText(endless) === null);
  check("attributedBody: a name with no tag after it is nothing", extractAttributedBodyText(raw("NSString\x05Hello")) === null);
  check("attributedBody: no name, and no bytes, are nothing", extractAttributedBodyText(raw("nothing here")) === null && extractAttributedBodyText(new Uint8Array(0)) === null);

  const hex = archived("via hex").toString("hex");
  check("attributedBodyFromHex reads sqlite3's hex, in either case", attributedBodyFromHex(hex) === "via hex" && attributedBodyFromHex(hex.toUpperCase()) === "via hex");
  check("attributedBodyFromHex refuses what is not hex", [null, "", "abc", "zz00"].every((bad) => attributedBodyFromHex(bad) === null));

  const row = {
    rowid: 1, guid: "G1", chat_guid: "C1", chat_identifier: "+15550100100", text: null, attributed_body_hex: hex,
    date_ns: "814295520000000000", is_from_me: 0, sender_handle: "+15550100100", service: "iMessage",
    associated_message_type: 0, associated_message_guid: null, date_edited_ns: null, date_retracted_ns: null, reply_to_guid: null,
  };
  check("A TEXT STORED ONLY IN attributedBody IS BACKED UP IN ITS OWN WORDS", recordsFromRows([row], [])[0]?.text === "via hex");
}
