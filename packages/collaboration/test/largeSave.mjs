// A whole-note save of the largest note the engine takes, in a process with about a workspace object's memory
// (128 MB). Before SUPA-489 the diff and the snapshot's base64 each took more than that, and the object was reset.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { diffChars } from "diff";
import { diffTextDetail, TRIM_ABOVE_UNITS } from "../src/textDiff.js";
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

test("a long note's trimmed diff rebuilds both texts and is as short as the whole one's", () => {
  const before = Array.from({ length: 12_000 }, (_, i) => `line ${i} 😀 of a long note\n`).join("");
  assert.ok(before.length * 2 > TRIM_ABOVE_UNITS, "long enough to be trimmed");
  const at = before.indexOf("line 6000 ");
  const edits = (parts) => parts.reduce((sum, part) => sum + (part.added || part.removed ? [...part.value].length : 0), 0);
  for (const after of [`${before.slice(0, at)}new words\n${before.slice(at)}`, before.slice(0, at) + before.slice(at + 40), `${before}more`, `more${before}`, before]) {
    const { parts, tier } = diffTextDetail(before, after);
    assert.equal(tier, "chars");
    assert.ok(parts.filter((part) => !part.added).map((part) => part.value).join("") === before);
    assert.ok(parts.filter((part) => !part.removed).map((part) => part.value).join("") === after);
    assert.equal(edits(parts), edits(diffChars(before, after)));
    assert.ok(parts.every((part, i) => i === 0 || part.added || part.removed || parts[i - 1].added || parts[i - 1].removed), "one unchanged stretch is one part");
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
