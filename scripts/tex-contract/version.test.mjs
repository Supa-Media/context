/**
 * The contract's version is counted from git and never saved, so two contract changes cannot conflict over it
 * (docs/decisions/texting-assistant/tex-service.md, "The contract's version is counted, never carried").
 *
 *   node --test scripts/tex-contract/version.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { contractVersion } from "../tex-contract.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CONTRACT = "packages/shared/src/texContract";
const SHARED = "packages/shared/src/texShared";

/** A repository with one contract file, whose first commit is the base, at 0.16.232. */
function repository() {
  const dir = mkdtempSync(join(tmpdir(), "tex-contract-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    git("add", "-A");
    git("commit", "-q", "-m", path);
  };
  git("init", "-q", "-b", "main");
  commit(`${CONTRACT}/a.cjs`, "1");
  const base = { commit: git("rev-parse", "HEAD"), version: "0.16.232" };
  return { dir, git, commit, base, version: () => contractVersion(dir, base) };
}

test("each commit that changes either folder is the next version, and no other commit is", () => {
  const repo = repository();
  assert.equal(repo.version(), "0.16.232");
  repo.commit("apps/mcp/src/index.js", "1");
  assert.equal(repo.version(), "0.16.232");
  repo.commit(`${CONTRACT}/a.cjs`, "2");
  assert.equal(repo.version(), "0.16.233");
  repo.commit(`${SHARED}/b.cjs`, "1");
  assert.equal(repo.version(), "0.16.234");
  // Going back to earlier bytes is still a new version, never the old number again.
  repo.commit(`${CONTRACT}/a.cjs`, "1");
  assert.equal(repo.version(), "0.16.235");
});

test("two branches that change different contract files merge without a conflict, and the version only goes up", () => {
  const repo = repository();
  for (const name of ["one", "two"]) {
    repo.git("checkout", "-q", "-b", name, "main");
    repo.commit(`${CONTRACT}/${name}.cjs`, name);
  }
  repo.git("checkout", "-q", "main");
  const seen = [repo.version()];
  for (const name of ["one", "two"]) {
    repo.git("merge", "-q", "--squash", name);
    repo.git("commit", "-q", "-m", name);
    seen.push(repo.version());
  }
  assert.deepEqual(seen, ["0.16.232", "0.16.233", "0.16.234"]);
});

test("a branch that merged main in counts at least what main counts", () => {
  const repo = repository();
  repo.git("checkout", "-q", "-b", "work");
  repo.commit(`${CONTRACT}/work.cjs`, "1");
  repo.git("checkout", "-q", "main");
  for (const text of ["2", "3", "4"]) repo.commit(`${CONTRACT}/a.cjs`, text);
  assert.equal(repo.version(), "0.16.235");
  repo.git("checkout", "-q", "work");
  repo.git("merge", "-q", "--no-edit", "main");
  const patch = Number(repo.version().split(".")[2]);
  assert.ok(patch >= 236, `counted ${patch}`);
});

test("a shallow clone or a history without the base is refused, never guessed at", () => {
  const repo = repository();
  repo.commit(`${CONTRACT}/a.cjs`, "2");
  const shallow = join(mkdtempSync(join(tmpdir(), "tex-contract-")), "clone");
  execFileSync("git", ["clone", "-q", "--depth", "1", `file://${repo.dir}`, shallow], { stdio: "pipe" });
  assert.throws(() => contractVersion(shallow, repo.base), /shallow/);
  assert.throws(() => contractVersion(repo.dir, { ...repo.base, commit: "f".repeat(40) }), /not in this commit's history/);
});

test("nothing in the repository carries the version or a fingerprint", () => {
  const read = (path) => readFileSync(join(ROOT, "scripts/tex-contract", path), "utf8");
  assert.equal(JSON.parse(read("package.json")).version, "0.0.0", "leave the version at 0.0.0: it is counted when the package is published");
  assert.equal(existsSync(join(ROOT, "scripts/tex-contract/contract.json")), false, "contract.json is retired: delete it");
  const newest = Math.max(...[...read("README.md").matchAll(/Since 0\.16\.(\d+)/g)].map((match) => Number(match[1])));
  assert.ok(newest <= 231, "describe a contract file at the top of that file, not by version in the README");
});
