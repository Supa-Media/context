// A whole-note save of the largest note the engine takes, in a process with about a workspace object's memory
// (128 MB). Before SUPA-489 the diff and the snapshot's base64 each took more than that, and the object was reset.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { diffChars } from "diff";
import { diffTextDetail } from "../src/textDiff.js";
import { base64ToBytes, bytesToBase64, MAX_NOTE_BYTES } from "../src/storage.js";

const SAVE = `
import { KeyedStore } from "./keyedStore.helpers.mjs";
import { readDocument, replaceText } from "../src/index.js";
const lines = [];
for (let i = 0, size = 0; size < ${MAX_NOTE_BYTES} - 200; i += 1) {
  lines.push("- line " + i + ": the quick brown fox jumps over the lazy dog\\n");
  size += lines.at(-1).length;
}
const store = new KeyedStore();
await store.put("notes-a.md", lines.join(""));
const before = await readDocument(store, "notes-a.md");
lines[100] = "- changed\\n";
const text = lines.join("");
await replaceText(store, "notes-a.md", { expectedEtag: before.etag, onlyCurrent: true, text });
if ((await readDocument(store, "notes-a.md")).text !== text) process.exit(1);
`;

test("a one-line change to a 4 MB note saves within 160 MB of heap", () => {
  // 160, not 128: the test's own in-memory store and lines are in this heap too, and a workspace object's are not.
  const run = spawnSync(process.execPath, ["--max-old-space-size=160", "--input-type=module", "--eval", SAVE], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr.slice(-2000));
});

// `replay.js` decides a merge from which characters a diff keeps, so the parts must be `diffChars`'s own.
test("the character diff answers exactly what diffChars does, on repeating text too", () => {
  let seed = 7;
  const next = (limit) => (seed = (seed * 48271) % 2147483647) % limit;
  const word = () => Array.from({ length: 1 + next(5) }, () => ["a", "b", " ", "\n", "😀", "\0", "\ud800"][next(7)]).join("");
  const shape = (parts) => parts.map(({ value, added, removed, count }) => [!!added, !!removed, count, value]);
  for (let run = 0; run < 20_000; run += 1) {
    const before = run % 2 ? word().repeat(1 + next(30)) : Array.from({ length: next(20) }, word).join("");
    let after = before;
    for (let edit = next(4); edit > 0; edit -= 1) {
      const at = next(after.length + 1);
      after = after.slice(0, at) + (next(2) ? word() : "") + after.slice(at + next(6));
    }
    assert.deepEqual(shape(diffTextDetail(before, after).parts), shape(diffChars(before, after)));
  }
});

test("base64 across slice boundaries reads back byte for byte", () => {
  for (const length of [0, 1, 0x7fff, 0x8000, 0x8001, 3 * 0x8000 + 5]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 31 + (i >> 8)) & 255);
    const encoded = bytesToBase64(bytes);
    assert.equal(encoded, Buffer.from(bytes).toString("base64"));
    assert.deepEqual(base64ToBytes(encoded), bytes);
  }
});
