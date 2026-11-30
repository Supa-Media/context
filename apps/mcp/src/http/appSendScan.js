/**
 * THE TOP-LEVEL `op` AND `text` OF AN APP CHAT CALL, READ AS ITS BODY STREAMS PAST (`appChatDoor.js`).
 *
 * The app's `send` carries its words beside up to four pictures and files in base64 (about 54 MB at most), and the
 * door hands the body to Tex's Worker as a stream, so nothing that size is held here. To record a send's words
 * (`tools/appSends.js`) the door passes the body through `sendScanner`: every byte goes on unchanged, and the scanner
 * keeps only the raw bytes of the top-level object's string keys and of the `op` and `text` values, each up to
 * `MAX_RAW` bytes; a string nested in an array or object (a picture, a file) is skipped with `indexOf`, never copied.
 *
 * Read as `JSON.parse` reads a valid body: the last of a repeated key wins, escapes are decoded by `JSON.parse` itself,
 * and anything that is not one JSON object (a leading byte-order mark included) reads as nothing. A body Tex's route
 * would refuse records nothing it can use, and a body the scanner reads as nothing keeps no words for its turn.
 *
 * `onEnd(found)` runs in the stream's flush, so Tex's Worker sees the end of the body only after it is done: a send is
 * recorded before Tex can log it. `found` is `{ op, text }` (a string, `NOT_STRING`, `TOO_LONG`, or undefined when
 * absent) or null.
 */

export const NOT_STRING = Symbol("not a string");
export const TOO_LONG = Symbol("too long");
/** The most raw bytes kept of one string: a send's text is at most 4,000 characters once trimmed, escapes included. */
export const MAX_RAW = 64 * 1024;

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const WANTED = new Set(["op", "text"]);
const isSpace = (byte) => byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;

/** A scanner state, fed chunk by chunk. */
function scanState() {
  const s = { phase: "start", depth: 0, inString: false, escape: false, role: "skip", raw: [], rawLength: 0, over: false, key: null, found: {} };
  const decode = () => {
    const bytes = new Uint8Array(s.rawLength);
    let at = 0;
    for (const part of s.raw) (bytes.set(part, at), (at += part.length));
    return JSON.parse(`"${new TextDecoder().decode(bytes)}"`);
  };
  const keep = (part) => {
    if ((s.role !== "key" && s.role !== "value") || s.over || part.length === 0) return;
    if (s.rawLength + part.length > MAX_RAW) return void (s.over = true);
    s.raw.push(part.slice());
    s.rawLength += part.length;
  };
  const startString = (role) => Object.assign(s, { inString: true, escape: false, role, raw: [], rawLength: 0, over: false });
  const endString = () => {
    s.inString = false;
    if (s.role === "key") {
      s.key = s.over ? null : decode();
      s.phase = "colon";
    } else if (s.role === "value") {
      s.found[s.key] = s.over ? TOO_LONG : decode();
      s.phase = "after";
    }
    s.raw = [];
    s.rawLength = 0;
  };
  const notString = () => {
    if (WANTED.has(s.key)) s.found[s.key] = NOT_STRING;
  };
  /** One byte outside a string. */
  const token = (byte) => {
    if (s.phase === "nested") {
      if (byte === QUOTE) startString("skip");
      else if (byte === 0x7b || byte === 0x5b) s.depth += 1;
      else if (byte === 0x7d || byte === 0x5d) {
        s.depth -= 1;
        if (s.depth === 0) s.phase = "after";
      }
      return;
    }
    if (isSpace(byte)) return;
    if (s.phase === "start") s.phase = byte === 0x7b ? "key" : "bad";
    else if (s.phase === "key") {
      if (byte === QUOTE) startString("key");
      else if (byte === 0x7d) s.phase = "done";
      else if (byte !== 0x2c) s.phase = "bad";
    } else if (s.phase === "colon") s.phase = byte === 0x3a ? "value" : "bad";
    else if (s.phase === "value") {
      if (byte === QUOTE) startString(WANTED.has(s.key) ? "value" : "skipValue");
      else if (byte === 0x7b || byte === 0x5b) (notString(), (s.phase = "nested"), (s.depth = 1));
      else (notString(), (s.phase = "primitive"));
    } else if (s.phase === "primitive" || s.phase === "after") {
      if (byte === 0x2c) s.phase = "key";
      else if (byte === 0x7d) s.phase = "done";
      else if (s.phase === "after") s.phase = "bad";
    } else s.phase = "bad";
  };
  return {
    feed(chunk) {
      let i = 0;
      while (i < chunk.length && s.phase !== "bad") {
        if (!s.inString) {
          token(chunk[i]);
          i += 1;
          continue;
        }
        if (s.escape) {
          keep(chunk.subarray(i, i + 1));
          s.escape = false;
          i += 1;
          continue;
        }
        const quote = chunk.indexOf(QUOTE, i);
        const slash = chunk.indexOf(BACKSLASH, i);
        const stop = quote === -1 ? slash : slash === -1 ? quote : Math.min(quote, slash);
        if (stop === -1) {
          keep(chunk.subarray(i));
          break;
        }
        keep(chunk.subarray(i, stop));
        if (chunk[stop] === BACKSLASH) {
          keep(chunk.subarray(stop, stop + 1));
          s.escape = true;
        } else {
          // A string value of a key not wanted, at the top level: the object goes on after it.
          if (s.role === "skipValue") (s.inString = false, (s.phase = "after"));
          else if (s.role === "skip") s.inString = false;
          else endString();
        }
        i = stop + 1;
      }
    },
    end() {
      return s.phase === "done" ? { op: s.found.op, text: s.found.text } : null;
    },
  };
}

/**
 * A TransformStream that passes every byte on unchanged and, at the end, hands `onEnd` what it read. `onEnd` is awaited
 * and never fails the stream: what it throws is swallowed.
 */
export function sendScanner(onEnd) {
  const state = scanState();
  let broken = false;
  return new TransformStream({
    transform(chunk, controller) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      if (!broken) {
        try {
          state.feed(bytes);
        } catch {
          broken = true;
        }
      }
      controller.enqueue(bytes);
    },
    async flush() {
      let found = null;
      try {
        found = broken ? null : state.end();
      } catch {
        found = null;
      }
      await Promise.resolve(onEnd(found)).catch(() => {});
    },
  });
}

/** What the scanner read of a whole body, for tests: the same reading, on bytes at once or in `chunks`. */
export function scanBytes(chunks) {
  const state = scanState();
  try {
    for (const chunk of chunks) state.feed(chunk);
    return state.end();
  } catch {
    return null;
  }
}
