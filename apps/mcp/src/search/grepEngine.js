/**
 * ripgrep's regex engine (the Rust `regex` crate, `apps/mcp/wasm/grep`), compiled to WebAssembly and imported as a
 * compiled module, the way Wrangler bundles a `.wasm` file (tests load it the same way: `test/tsHook.mjs`).
 *
 * It runs in time linear in the text, whatever the pattern: no backtracking, so no pattern can hold the gateway or a
 * workspace object for long. What it leaves out (lookaround, backreferences) is refused when the pattern compiles.
 */

// `#grep-wasm` is the `.wasm` file in a Worker and `node/grepWasm.js` under Node (`package.json` `imports`).
import grepModule from "#grep-wasm";

const IGNORE_CASE = 1;
const LITERAL = 2;
/** Matching lines one text reports at most. */
const MAX_LINES_PER_TEXT = 10_000;

let exports = null;
const engine = () => (exports ??= new WebAssembly.Instance(grepModule, {}).exports);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `bytes` copied into the module's memory; answers its pointer. Free it with `dealloc(ptr, bytes.length)`. */
function copyIn(wasm, bytes) {
  const ptr = wasm.alloc(bytes.length);
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
  return ptr;
}

/**
 * One pattern, compiled: `lines(text, limit)` answers the text's matching lines as `{index, column}` (the line's index
 * from 0, the byte in that line where the match starts), at most `limit`. `release()` frees it.
 *
 * @returns {{lines: (text: string | Uint8Array, limit?: number) => {index: number, column: number}[], release: () => void} | null}
 *   null for a pattern the engine refuses
 */
export function compilePattern(pattern, { regex = false, caseSensitive = false } = {}) {
  const wasm = engine();
  const source = encoder.encode(pattern);
  const ptr = copyIn(wasm, source);
  const handle = wasm.compile(ptr, source.length, (caseSensitive ? 0 : IGNORE_CASE) | (regex ? 0 : LITERAL));
  wasm.dealloc(ptr, source.length);
  if (handle === 0) return null;
  let live = true;
  return {
    lines(text, limit = MAX_LINES_PER_TEXT) {
      if (!live) throw new Error("released");
      const cap = Math.max(0, Math.min(limit, MAX_LINES_PER_TEXT));
      if (cap === 0) return [];
      // A text already in UTF-8 is matched as it is, with nothing decoded.
      const bytes = typeof text === "string" ? encoder.encode(text) : text;
      const textPtr = copyIn(wasm, bytes);
      const outBytes = cap * 8;
      const outPtr = wasm.alloc(outBytes);
      try {
        const count = wasm.find_lines(handle, textPtr, bytes.length, outPtr, cap);
        const pairs = new Uint32Array(wasm.memory.buffer, outPtr, count * 2);
        const found = [];
        for (let i = 0; i < count; i += 1) found.push({ index: pairs[i * 2], column: pairs[i * 2 + 1] });
        return found;
      } finally {
        wasm.dealloc(textPtr, bytes.length);
        wasm.dealloc(outPtr, outBytes);
      }
    },
    release() {
      if (live) wasm.release(handle);
      live = false;
    },
  };
}

/**
 * What a trigram index (`workspaceStore/grepIndex.js`) can be asked for a pattern: `match` is the FTS5 expression every
 * matching text satisfies, empty where the pattern names nothing the index holds; `crosses` is whether one match can
 * take in several lines, or asks where the whole text starts or ends. `null` for a pattern that does not parse.
 *
 * @returns {{match: string, crosses: boolean} | null}
 */
export function planPattern(pattern, { regex = false, caseSensitive = false } = {}) {
  const wasm = engine();
  const source = encoder.encode(pattern);
  const ptr = copyIn(wasm, source);
  const at = wasm.plan(ptr, source.length, (caseSensitive ? 0 : IGNORE_CASE) | (regex ? 0 : LITERAL));
  wasm.dealloc(ptr, source.length);
  if (at === 0) return null;
  const length = new DataView(wasm.memory.buffer).getUint32(at, true);
  const text = decoder.decode(new Uint8Array(wasm.memory.buffer, at + 4, length));
  wasm.dealloc(at, length + 4);
  return { crosses: text[0] === "1", match: text.slice(1) };
}

/** The characters of a line before byte `column`: where a match starts, as a JavaScript string index. */
export function charColumn(line, column) {
  return decoder.decode(encoder.encode(line).subarray(0, column)).length;
}
