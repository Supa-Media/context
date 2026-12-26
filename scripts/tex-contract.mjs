#!/usr/bin/env node
/**
 * THE CONTRACT TEX PINS: `@supa-media/tex-contract` (`docs/decisions/texting-assistant/tex-service.md`, "How the
 * shared contract reaches Tex").
 *
 * The package is `packages/shared/src/texContract` and `packages/shared/src/texShared`, exactly as Context's gateway
 * imports them, with the manifest in `scripts/tex-contract/`. Context reads the source; Tex, in its own repository,
 * pins a published version.
 *
 * NO PULL REQUEST CARRIES A VERSION. A number or a fingerprint saved in the repository made any two contract changes
 * conflict, so the version is worked out from git instead: `BASE`, plus one for every commit since then that touched
 * either folder. Every commit on main therefore has exactly one version, publishing and the gateway's deploy work out
 * the same one from the same commit, and a later commit never has a lower one. The version in
 * `scripts/tex-contract/package.json` stays `0.0.0` and is filled in only in the packed copy.
 *
 *   node scripts/tex-contract.mjs --version [REPO]  print the version of the commit checked out in REPO (default: here)
 *   node scripts/tex-contract.mjs --taken-back      print the versions this commit has gone back from (a revert), or an empty line
 *   node scripts/tex-contract.mjs --pack DIR        lay the package out in DIR, an empty folder, as `npm publish` takes it
 *
 * All need the whole history (`fetch-depth: 0` in a workflow, `git fetch --unshallow` in a shallow clone).
 * Publishing is `publish-tex-contract.yml`, by hand and from main only, as for every package this repository ships.
 */

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FOLDERS = ["texContract", "texShared"];
const SOURCE = join(ROOT, "packages/shared/src");
const MANIFEST = join(ROOT, "scripts/tex-contract");

/** Every file of the two folders, as `folder/…` paths, sorted. */
export function contractFiles(source = SOURCE) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) out.push(relative(source, path).split("\\").join("/"));
    }
  };
  for (const folder of FOLDERS) walk(join(source, folder));
  return out.sort();
}

/**
 * Where counting starts: the last commit that carried a version, and that version. To move to a new minor or major,
 * or if main's history is ever rewritten, name a newer commit here with a version above every published one.
 */
export const BASE = { commit: "be12997388d8dbc5ab519d0a6828bc4081e32d8c", version: "0.16.232" };

const PATHS = FOLDERS.map((folder) => `packages/shared/src/${folder}`);

/** The commits after `base` that changed the contract, oldest first. Throws, never guesses, when git cannot say. */
function contractCommits(repo, base) {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();
  if (git("rev-parse", "--is-shallow-repository") !== "false") {
    throw new Error("The contract's version is counted from git history and this clone is shallow: use fetch-depth: 0, or git fetch --unshallow.");
  }
  try {
    git("merge-base", "--is-ancestor", base.commit, "HEAD");
  } catch {
    throw new Error(`The contract's version is counted from ${base.commit.slice(0, 12)}, which is not in this commit's history. Merge main, or set BASE in scripts/tex-contract.mjs if main was rewritten.`);
  }
  // --full-history: whether a commit counts depends on that commit alone, so a later commit never counts fewer.
  const listed = git("rev-list", "--reverse", "--topo-order", "--full-history", `${base.commit}..HEAD`, "--", ...PATHS.map((path) => `:(top)${path}`));
  return { git, commits: listed === "" ? [] : listed.split("\n") };
}

/** The version `changes` contract commits after `base`. */
function versionAt(base, changes) {
  const [major, minor, patch] = base.version.split(".").map(Number);
  return `${major}.${minor}.${patch + changes}`;
}

/** The contract version of the commit checked out in `repo`. */
export function contractVersion(repo = ROOT, base = BASE) {
  return versionAt(base, contractCommits(repo, base).commits.length);
}

/**
 * The versions this commit has gone back from: its contract is, byte for byte, that of an earlier version, and changes
 * or removes a file theirs had. A revert is a new commit, so it counts up and "at least Tex's version" alone would let it out from under a
 * live Tex that uses what it took away. The gateway's deploy refuses a Tex on one of these (`wait-health.mjs
 * --not-contract`, docs/deploy-order.md). Empty for a commit that went back to nothing.
 */
export function takenBack(repo = ROOT, base = BASE) {
  const { git, commits } = contractCommits(repo, base);
  const states = [base.commit, ...commits];
  const trees = git("rev-parse", ...states.flatMap((commit) => PATHS.map((path) => `${commit}:${path}`))).split("\n");
  const contractOf = (at) => trees.slice(at * PATHS.length, (at + 1) * PATHS.length).join(" ");
  const now = contractOf(states.length - 1);
  const first = states.findIndex((_, at) => contractOf(at) === now);
  // Only putting back whole files is exempt: a Tex on the version in between can't be using them. Lines put back into
  // a file can tighten a check that Tex relies on being loose.
  const changes = (at) => git("diff", "--no-renames", "--name-only", "--diff-filter=a", states[at], "HEAD", "--", ...PATHS.map((path) => `:(top)${path}`)) !== "";
  return states.map((_, at) => at).filter((at) => at > first && contractOf(at) !== now && changes(at)).map((at) => versionAt(base, at));
}

function pack(dir) {
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`${dir} is not empty`);
  const version = contractVersion();
  mkdirSync(dir, { recursive: true });
  for (const folder of FOLDERS) cpSync(join(SOURCE, folder), join(dir, folder), { recursive: true });
  const manifest = { ...JSON.parse(readFileSync(join(MANIFEST, "package.json"), "utf8")), version };
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  cpSync(join(MANIFEST, "README.md"), join(dir, "README.md"));
  cpSync(join(ROOT, "LICENSE"), join(dir, "LICENSE"));
  console.log(`Packed ${manifest.name}@${version} into ${dir}: ${contractFiles(dir).length} files.`);
}

function main(argv) {
  const [command, dir] = argv;
  if (command === "--version") return console.log(contractVersion(dir));
  if (command === "--taken-back") return console.log(takenBack(dir).join(","));
  if (command === "--pack" && dir) return pack(dir);
  console.error("usage: tex-contract.mjs --version [REPO] | --taken-back [REPO] | --pack DIR");
  process.exit(2);
}

if (process.argv[1] && statSync(process.argv[1]).isFile() && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
