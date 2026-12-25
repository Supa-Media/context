#!/usr/bin/env node
/**
 * STOP REDOING FINISHED WORK OVER THE CONTRACT NUMBER (SUPA-400, item 2).
 *
 * Each change to the shared contract (packages/shared/src/texContract, texShared) records a version in
 * scripts/tex-contract/package.json and contract.json. Authors pick "main's version + 1" on their branch, so when
 * another contract change merges first, the number is taken: the branch takes main in again, bumps again, and the new
 * head loses its approvals (19 of 24 contract changes on Dec 24, 2026).
 *
 *   node scripts/tex-contract-merge.mjs assign [--onto <main ref>]
 *       Write the next number after <main ref> (default origin/main) into this tree, and record the hash.
 *       Run it when updating a branch, or in the merge step, so nobody picks the number by hand.
 *
 *   node scripts/tex-contract-merge.mjs carries --approved <sha> --head <sha> [--main <ref>]
 *       Exit 0 when the head differs from the approved commit only by main commits and the contract number
 *       (and the recorded version in contract.json). Then the approval of <sha> still counts for <sha head>.
 *       Exit 1 otherwise, and say which file changed. Exit 2 on bad input.
 *
 *   node scripts/tex-contract-merge.mjs --self-test
 *
 * HOW TO USE IT (docs/decisions/repository-and-review.md, "The contract number is assigned, not picked")
 *
 *   Author, when a contract change conflicts with main on the number:
 *     git merge origin/main        (or rebase), keep either side of the two number files, then
 *     node scripts/tex-contract-merge.mjs assign
 *     git commit -am "Take main in and assign the contract number"
 *   Do not edit anything else in that commit.
 *
 *   Reviewer or merge check, before asking for approval again:
 *     node scripts/tex-contract-merge.mjs carries --approved <approved sha> --head <new head sha>
 *   Exit 0: the new head differs from the approved commit only by main and the contract number.
 *   Exit 1: something else changed, so the new head needs approval again. Exit 2: bad input.
 *   Until the review rule is changed by an approved pull request, an approval of an older commit still
 *   does not count; this command only gives the reviewer the proof to decide on.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contractHash } from "./tex-contract.mjs";

const PKG = "scripts/tex-contract/package.json";
const REC = "scripts/tex-contract/contract.json";
const NUMBER_FILES = new Set([PKG, REC]);

const git = (args, opts = {}) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 << 20, ...opts });
const gitOk = (args) => { try { git(args, { stdio: ["ignore", "pipe", "ignore"] }); return true; } catch { return false; } };

export function nextVersion(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim());
  if (!m) throw new Error(`not a version: ${version}`);
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

/** Replace only the top-level "version" value, keeping every other byte. */
export function withVersion(text, version) {
  let done = false;
  const out = text.replace(/^(\s*"version":\s*")[^"]*(")/m, (_, a, b) => { done = true; return a + version + b; });
  if (!done) throw new Error("no version field");
  return out;
}

/** Drop the version value so two copies that differ only by number compare equal. */
export function withoutVersion(text) {
  return text
    .replace(/^(\s*"version":\s*")[^"]*(")/m, "$1<version>$2")
    .replace(/^(\s*"hash":\s*")[^"]*(")/m, "$1<hash>$2");
}

function show(ref, path) {
  try { return git(["show", `${ref}:${path}`]); } catch { return null; }
}

function assign(onto) {
  const root = git(["rev-parse", "--show-toplevel"]).trim();
  const mainVersion = JSON.parse(git(["show", `${onto}:${PKG}`])).version;
  const mainHash = JSON.parse(git(["show", `${onto}:${REC}`])).hash;
  const hash = contractHash(join(root, "packages/shared/src"));
  if (hash === mainHash) {
    console.log(`The contract is unchanged from ${onto} (${mainVersion}); no number needed.`);
    return 0;
  }
  const version = nextVersion(mainVersion);
  for (const file of [PKG, REC]) {
    const path = join(root, file);
    writeFileSync(path, withVersion(readFileSync(path, "utf8"), version));
  }
  const rec = JSON.parse(readFileSync(join(root, REC), "utf8"));
  rec.hash = hash;
  writeFileSync(join(root, REC), `${JSON.stringify(rec, null, 2)}\n`);
  console.log(`Assigned @supa-media/tex-contract ${version} (next after ${mainVersion} on ${onto}).`);
  return 0;
}

/**
 * Files whose content differs between two trees, ignoring the version value, and the recorded hash, in the two number files.
 * Returns the list of paths that differ in substance.
 */
export function substantiveDiff(a, b) {
  const paths = git(["diff", "--name-only", "--no-renames", a, b]).split("\n").filter(Boolean);
  const out = [];
  for (const p of paths) {
    if (!NUMBER_FILES.has(p)) { out.push(p); continue; }
    const ta = show(a, p), tb = show(b, p);
    if (ta === null || tb === null || withoutVersion(ta) !== withoutVersion(tb)) out.push(p);
  }
  return out;
}

/** A directory that can hold a temporary index: /tmp when it can, else the git dir (the box's /tmp can run out of inodes). */
function indexDir() {
  try { const d = mkdtempSync(join(tmpdir(), "tcm-")); rmSync(d, { recursive: true, force: true }); return tmpdir(); } catch { return git(["rev-parse", "--absolute-git-dir"]).trim(); }
}

/** Put <from>'s copy of each conflicted number file into <tree>, and return the new tree. */
function resolveNumberFiles(tree, from, paths) {
  const index = join(indexDir(), `tcm-index-${process.pid}-${Date.now()}`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    git(["read-tree", tree], { env });
    for (const p of paths) {
      const entry = git(["ls-tree", from, "--", p], { env }).trim();
      if (!entry) { git(["update-index", "--force-remove", "--", p], { env }); continue; }
      const [meta, path] = entry.split("\t");
      const [mode, , oid] = meta.split(" ");
      git(["update-index", "--add", "--cacheinfo", `${mode},${oid},${path}`], { env });
    }
    return git(["write-tree"], { env }).trim();
  } finally {
    rmSync(index, { force: true });
  }
}

function carries(approved, head, main) {
  for (const ref of [approved, head, main]) {
    if (!gitOk(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) { console.error(`unknown commit: ${ref}`); return 2; }
  }
  const baseA = git(["merge-base", approved, main]).trim();
  const baseH = git(["merge-base", head, main]).trim();
  // The approved commit's own work, laid on the head's base. Conflicts mean main and the change touch the same lines.
  // Main and the approved change both renumber the contract, so those two files conflict by design.
  // Take main's copy there; the comparison below ignores the version value anyway.
  let merged;
  try {
    merged = git(["merge-tree", "--write-tree", `--merge-base=${baseA}`, baseH, approved]).split("\n")[0].trim();
  } catch (e) {
    const lines = String(e.stdout ?? "").split("\n");
    merged = lines[0].trim();
    const conflicted = new Set();
    for (const line of lines.slice(1)) {
      if (line.trim() === "") break;
      const m = /^\d+ [0-9a-f]+ [123]\t(.+)$/.exec(line);
      if (m) conflicted.add(m[1]);
    }
    const others = [...conflicted].filter((p) => !NUMBER_FILES.has(p));
    if (!merged || conflicted.size === 0 || others.length > 0) {
      console.log(`Approval does not carry: laying the approved change on the new main conflicts${others.length ? ` in ${others.join(", ")}` : ""}.`);
      return 1;
    }
    merged = resolveNumberFiles(merged, baseH, conflicted);
  }
  const changed = substantiveDiff(merged, head);
  // The head must still contain main as it stands, otherwise it is behind and not a mechanical update.
  if (!gitOk(["merge-base", "--is-ancestor", baseH, head])) changed.push("(head does not contain its base)");
  if (changed.length === 0) {
    console.log(`Approval carries: ${head.slice(0, 10)} differs from approved ${approved.slice(0, 10)} only by main and the contract number.`);
    return 0;
  }
  console.log(`Approval does not carry: changed besides main and the contract number: ${changed.join(", ")}`);
  return 1;
}

function selfTest() {
  const assert = (ok, what) => { if (!ok) throw new Error(`self-test: ${what}`); };
  assert(nextVersion("0.16.232") === "0.16.233", "next patch");
  assert(nextVersion("1.2.9") === "1.2.10", "carry digits");
  const pkg = '{\n  "name": "x",\n  "version": "0.16.1",\n  "license": "MIT"\n}\n';
  assert(withVersion(pkg, "0.16.2") === pkg.replace("0.16.1", "0.16.2"), "withVersion keeps bytes");
  assert(withoutVersion(pkg) === withoutVersion(withVersion(pkg, "9.9.9")), "withoutVersion");
  console.log("tex-contract-merge self-test passed");
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--self-test")) return selfTest();
  const cmd = argv[0];
  if (cmd === "assign") process.exit(assign(arg("--onto", "origin/main")));
  if (cmd === "carries") {
    const approved = arg("--approved"), head = arg("--head");
    if (!approved || !head) { console.error("usage: carries --approved <sha> --head <sha> [--main <ref>]"); process.exit(2); }
    process.exit(carries(approved, head, arg("--main", "origin/main")));
  }
  console.error("usage: tex-contract-merge.mjs assign [--onto <ref>] | carries --approved <sha> --head <sha> [--main <ref>] | --self-test");
  process.exit(2);
}

main();
