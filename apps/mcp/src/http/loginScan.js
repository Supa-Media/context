/**
 * Keeps a login out of the answer to a request it was added to (computer-logins.md). A website that repeats it, in a
 * header, a page, an error or part-way through a stream, must not hand it to the computer.
 *
 * It looks for the login as it is and as answers commonly write one: with its scheme, inside Basic's base64, escaped for
 * a URL or for JSON, in base64 wherever it starts, or in hex. A website set on giving a login away could still spell it another way: it has
 * the login already, and is one the person saved it for.
 */

const MIN = 8;
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
/** One byte to one character both ways of the plain ASCII a login is, whatever else the answer holds. */
const LATIN = "latin1";

/**
 * `bytes` in base64 as they show inside a longer text, where 0, 1 or 2 bytes before them share their first character. The
 * characters at either end that say something of what is beside them are left out.
 */
function base64Inside(bytes) {
  return [0, 1, 2].map((before) => {
    const all = btoa(String.fromCharCode(...new Uint8Array(before), ...bytes));
    return all.slice(Math.ceil((before * 4) / 3), Math.floor(((before + bytes.length) * 4) / 3));
  });
}

/** Every spelling of `secrets` to look for, longest first. */
export function spellingsOf(secrets) {
  const plain = new Set();
  for (const secret of secrets) {
    if (typeof secret !== "string") continue;
    plain.add(secret);
    const [, scheme, value] = /^(\S+) (.+)$/.exec(secret) ?? [];
    if (value === undefined) continue;
    plain.add(value);
    if (scheme.toLowerCase() !== "basic") continue;
    try {
      const pair = atob(value);
      plain.add(pair);
      plain.add(pair.slice(pair.indexOf(":") + 1));
    } catch {
      // Not base64: the value itself is looked for all the same.
    }
  }
  const all = new Set();
  for (const text of plain) {
    if (text.length < MIN) continue;
    const bytes = new TextEncoder().encode(text);
    const base64 = base64Inside(bytes.subarray(0, 16_384)).flatMap((each) => [each, encodeURIComponent(each), each.replaceAll("/", "\\/"), each.replaceAll("+", "-").replaceAll("/", "_")]);
    const json = JSON.stringify(text).slice(1, -1);
    for (const each of [text, encodeURIComponent(text), encodeURIComponent(text).toLowerCase(), json, json.replaceAll("/", "\\/"), ...base64, hex(bytes), hex(bytes).toUpperCase()]) all.add(each);
  }
  return [...all].sort((a, b) => b.length - a.length);
}

/** Whether `text` holds any of them. */
export const holds = (text, spellings) => spellings.some((each) => text.includes(each));

/** How many characters at the end of `text` could be the start of one. */
function heldBack(text, spellings) {
  let longest = 0;
  for (const each of spellings) {
    for (let size = Math.min(each.length - 1, text.length); size > longest; size -= 1) {
      if (text.endsWith(each.slice(0, size))) longest = size;
    }
  }
  return longest;
}

/**
 * `body` passed on piece by piece. Only an ending that could be the start of a login waits for the next piece, so a
 * streamed answer is not held up. One that holds a login is cut there, with none of it handed on, and `found` is told.
 * A cut is an error to the reader. With `last`, the stream ends with those bytes instead, for a format that has its own
 * way to say so: an error doesn't always reach the far end as one.
 */
export function withoutLogins(body, spellings, { found, done, last } = {}) {
  const reader = body.getReader();
  const decoder = new TextDecoder(LATIN);
  let rest = new Uint8Array(0);
  let over = false;
  const end = (how) => {
    if (over) return;
    over = true;
    done?.(how);
  };
  const cutShort = (controller) => {
    if (last === undefined) return controller.error(new Error("stopped"));
    controller.enqueue(last);
    controller.close();
  };
  return new ReadableStream({
    async pull(controller) {
      try {
        // A piece that is all held back asks for the next one, so the reader is never left with nothing coming.
        for (;;) {
          const part = await reader.read();
          if (part.done) {
            if (rest.length > 0) controller.enqueue(rest);
            end("whole");
            return controller.close();
          }
          const joined = new Uint8Array(rest.length + part.value.length);
          joined.set(rest);
          joined.set(part.value, rest.length);
          const text = decoder.decode(joined);
          if (holds(text, spellings)) {
            found?.();
            end("login");
            void reader.cancel().catch(() => null);
            return cutShort(controller);
          }
          const keep = heldBack(text, spellings);
          rest = joined.slice(joined.length - keep);
          if (joined.length > keep) return controller.enqueue(joined.subarray(0, joined.length - keep));
        }
      } catch {
        // What went wrong could quote the request.
        end("cut");
        cutShort(controller);
      }
    },
    async cancel() {
      end("left");
      await reader.cancel().catch(() => null);
    },
  });
}
