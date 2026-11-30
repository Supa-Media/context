#!/usr/bin/env node
/**
 * DRY RUN OF THE FRESH PUBLIC REPOSITORY (docs/tex-departure.md).
 *
 * When Tex deploys from its own private repository, the plan is a fresh public `context` repository made of one
 * clean commit, with no history behind it. This script builds that commit's tree, without touching any branch, ref or
 * remote, and scans every file in it for what must never be public:
 *
 *   - secrets: private keys, provider tokens in their known shapes, JWTs, and long random values assigned to a name
 *     that says secret, token, key or password;
 *   - internal hostnames: a Workers subdomain, a Convex deployment name, an R2 endpoint, a bucket host;
 *   - account identifiers: 32-character hex values next to the word account, and any literal you pass in
 *     `PUBLIC_TREE_EXTRA` (a newline-separated file of strings that must not appear, kept outside the repository,
 *     because writing the real ones here would publish them);
 *   - fixture values that look real: email addresses outside the reserved example domains, and phone numbers
 *     outside the 555 exchange.
 *
 * It prints a report and exits 0. Nothing it finds is printed whole: a value is shown as its first few characters
 * and its length.
 *
 * How the tree is built: the HEAD tree, less the paths that leave with Tex (`LEAVES`, or `--keep-tex` to scan the
 * tree as it is), written with a throwaway index into a tree object and a commit with no parent and no ref. The
 * commit id is printed, so the same tree can be inspected again (`git ls-tree -r <id>`); it is garbage collected
 * like any unreferenced object.
 *
 * Usage: node scripts/public-tree-dry-run.mjs [--keep-tex] [--json] [--limit N]
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BINARY, LEAVES, MAX_BYTES, masked, scanText } from "./lib/publicValues.mjs";


const args = process.argv.slice(2);
const keepTex = args.includes("--keep-tex");
const asJson = args.includes("--json");
const limitAt = args.indexOf("--limit");
const LIMIT = limitAt >= 0 ? Number(args[limitAt + 1]) || 20 : 20;

const git = (argv, options = {}) => execFileSync("git", argv, { encoding: "utf8", maxBuffer: 1 << 30, ...options });

/** The fresh tree: HEAD's, less what leaves, as a parentless commit no ref points at. */
function buildTree() {
  const scratch = mkdtempSync(join(tmpdir(), "public-tree-"));
  const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "index") };
  try {
    git(["read-tree", "HEAD"], { env });
    if (!keepTex) for (const path of LEAVES) git(["rm", "-r", "--cached", "--quiet", "--ignore-unmatch", "--", path], { env });
    const tree = git(["write-tree"], { env }).trim();
    const commit = git(["commit-tree", tree, "-m", "Context (dry run of a fresh public tree)"], {
      env: { ...env, GIT_AUTHOR_NAME: "dry run", GIT_AUTHOR_EMAIL: "dry-run@example.com", GIT_COMMITTER_NAME: "dry run", GIT_COMMITTER_EMAIL: "dry-run@example.com" },
    }).trim();
    return { tree, commit };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Every blob in the tree: `{ path, sha, size }`. */
function blobsOf(tree) {
  return git(["ls-tree", "-r", "-l", "--full-tree", tree])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split("\t");
      const [, type, sha, size] = meta.split(/\s+/);
      return type === "blob" ? { path, sha, size: Number(size) } : null;
    })
    .filter(Boolean);
}

/** Strings that must not appear, from a file kept outside the repository. */
function extraLiterals() {
  const file = process.env.PUBLIC_TREE_EXTRA;
  if (!file) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length >= 6 && !line.startsWith("#"));
}

function scan(blobs) {
  const extras = extraLiterals();
  const findings = [];
  let scanned = 0;
  let skipped = 0;
  for (const blob of blobs) {
    if (BINARY.test(blob.path) || blob.size > MAX_BYTES) {
      skipped++;
      continue;
    }
    const text = git(["cat-file", "blob", blob.sha]);
    if (text.includes("\u0000")) {
      skipped++;
      continue;
    }
    scanned++;
    for (const finding of scanText(text)) findings.push({ ...finding, path: blob.path });
    if (extras.length > 0) {
      text.split("\n").forEach((line, index) => {
        for (const literal of extras) {
          if (line.includes(literal)) findings.push({ category: "listed literal", name: "a string from PUBLIC_TREE_EXTRA", path: blob.path, line: index + 1, value: literal });
        }
      });
    }
  }
  return { findings, scanned, skipped };
}

function report({ tree, commit }, blobs, { findings, scanned, skipped }) {
  const byRule = new Map();
  for (const finding of findings) {
    const key = `${finding.category}: ${finding.name}`;
    if (!byRule.has(key)) byRule.set(key, []);
    byRule.get(key).push(finding);
  }
  if (asJson) {
    const rules = [...byRule].map(([rule, list]) => ({
      rule,
      count: list.length,
      distinct: new Set(list.map((item) => item.value)).size,
      files: [...new Set(list.map((item) => item.path))].length,
      at: list.slice(0, LIMIT).map((item) => ({ path: item.path, line: item.line, value: masked(item.value) })),
    }));
    console.log(JSON.stringify({ tree, commit, keepTex, files: blobs.length, scanned, skipped, rules }, null, 2));
    return;
  }
  console.log(`Fresh public tree: ${tree} (commit ${commit}, no parent, no ref)`);
  console.log(`${blobs.length} files${keepTex ? "" : `, without ${LEAVES.join(", ")}`}; ${scanned} scanned, ${skipped} binary or oversized skipped.`);
  if (byRule.size === 0) {
    console.log("Nothing found.");
    return;
  }
  for (const [rule, list] of [...byRule].sort((a, b) => a[0].localeCompare(b[0]))) {
    const distinct = new Set(list.map((item) => item.value));
    const files = new Set(list.map((item) => item.path));
    console.log(`\n${rule}: ${list.length} hits, ${distinct.size} distinct values, in ${files.size} files`);
    const byValue = new Map();
    for (const item of list) {
      if (!byValue.has(item.value)) byValue.set(item.value, []);
      byValue.get(item.value).push(item);
    }
    for (const [value, where] of [...byValue].sort((a, b) => b[1].length - a[1].length).slice(0, LIMIT)) {
      const places = where.slice(0, 3).map((item) => `${item.path}:${item.line}`).join(", ");
      console.log(`  ${masked(value)} ×${where.length}: ${places}${where.length > 3 ? ", …" : ""}`);
    }
  }
}

const built = buildTree();
const blobs = blobsOf(built.tree);
report(built, blobs, scan(blobs));
