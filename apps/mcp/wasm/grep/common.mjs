#!/usr/bin/env node
/**
 * Writes `src/common.hex`: roughly how common each trigram is in notes, from this repository's own Markdown and source,
 * so `src/plan.rs` can ask the index for a pattern's rarest ones. Only speed rests on it, never what a grep finds, so it
 * need not be made again when the text changes.
 *
 * 65,536 places of four bits, one for each value of a trigram's hash: log2 of how many 4 KB pieces of text hold it,
 * and the largest where several trigrams share a place.
 *
 *   node apps/mcp/wasm/grep/common.mjs
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../../..");
const files = execFileSync("git", ["ls-files", "*.md", "*.ts", "*.tsx", "*.js", "*.mjs"], { cwd: root, maxBuffer: 1 << 28 }).toString().split("\n").filter(Boolean);
const PIECE = 4096;
const held = new Map();
for (const file of files.filter((_, n) => n % 2 === 0)) {
  const text = readFileSync(join(root, file), "latin1").toLowerCase();
  for (let from = 0; from < text.length; from += PIECE) {
    const seen = new Set();
    for (let at = from; at < Math.min(text.length, from + PIECE) - 2; at += 1) {
      seen.add((text.charCodeAt(at) << 16) | (text.charCodeAt(at + 1) << 8) | text.charCodeAt(at + 2));
    }
    for (const gram of seen) held.set(gram, (held.get(gram) ?? 0) + 1);
  }
}
const place = new Uint8Array(65_536);
for (const [gram, count] of held) {
  const at = Math.imul(gram, 0x9e3779b1) >>> 16;
  place[at] = Math.max(place[at], Math.min(15, Math.ceil(Math.log2(count + 1))));
}
const digits = Array.from(place, (value) => value.toString(16)).join("");
// Text, so a change to it can be read as a diff: a digit a place, 128 to a line.
writeFileSync(join(here, "src/common.hex"), `${digits.match(/.{128}/g).join("\n")}\n`);
