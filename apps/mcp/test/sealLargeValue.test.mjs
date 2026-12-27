// The backup copy of a 4 MB note's editing history is sealed in the gateway, and its ciphertext written as base64.
// Byte by byte that took about 450 MB, past a Worker's memory (SUPA-489).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fromBase64Url, toBase64, toBase64Url } from "../src/encryption/primitives.js";

test("14 MB of ciphertext is encoded within 128 MB of heap", () => {
  const source = `
    import { toBase64Url } from "../src/encryption/primitives.js";
    const length = 14 * 1024 * 1024;
    if (toBase64Url(new Uint8Array(length).fill(7)).length !== Math.ceil((length * 4) / 3)) process.exit(1);
  `;
  const run = spawnSync(process.execPath, ["--max-old-space-size=128", "--input-type=module", "--eval", source], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr.slice(-2000));
});

test("both alphabets read back byte for byte across slice boundaries", () => {
  for (const length of [0, 1, 0x7fff, 0x8000, 0x8001, 3 * 0x8000 + 5]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 31 + (i >> 8)) & 255);
    assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
    assert.equal(toBase64Url(bytes), Buffer.from(bytes).toString("base64url"));
    assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
  }
});
