/**
 * The contract's version is counted from git and never saved, so two contract changes cannot conflict over it
 * (docs/decisions/texting-assistant/tex-service.md, "The contract's version is counted, never carried").
 *
 *   node --test scripts/tex-contract/version.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { contractVersion, takenBack } from "../tex-contract.mjs";
import { judge, parseArgs } from "../wait-health.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CONTRACT = "packages/shared/src/texContract";
const SHARED = "packages/shared/src/texShared";

/** A repository with a file in each contract folder, whose second commit is the base, at 0.16.232. */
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
  commit(`${SHARED}/s.cjs`, "1");
  commit(`${CONTRACT}/a.cjs`, "1");
  const base = { commit: git("rev-parse", "HEAD"), version: "0.16.232" };
  return { dir, git, commit, base, version: () => contractVersion(dir, base), takenBack: () => takenBack(dir, base) };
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

/** What the gateway's deploy says to a live Tex on `tex`, as the workflows ask it. */
function deployCheck(repo, tex) {
  const args = parseArgs(["https://tex.example/health", "--max-contract", repo.version(), "--not-contract", repo.takenBack().join(",")]);
  return judge(200, { ok: true, contract: tex }, args);
}

test("a revert cannot deploy from under a live Tex that uses what it took away", () => {
  const repo = repository();
  repo.commit(`${CONTRACT}/a.cjs`, "2"); // 0.16.233
  repo.commit(`${CONTRACT}/door.cjs`, "1"); // 0.16.234, the one Tex took
  assert.deepEqual(repo.takenBack(), []);
  assert.equal(deployCheck(repo, "0.16.234"), null);

  repo.git("revert", "--no-edit", "HEAD"); // 0.16.235, the bytes of 0.16.233
  assert.equal(repo.version(), "0.16.235");
  assert.deepEqual(repo.takenBack(), ["0.16.234"]);
  assert.match(deployCheck(repo, "0.16.234"), /tex-contract 0\.16\.234, which this commit takes back/);
  for (const fine of ["0.16.231", "0.16.232", "0.16.233", "0.16.235"]) assert.equal(deployCheck(repo, fine), null, fine);
  assert.match(deployCheck(repo, "0.16.236"), /newer than/);

  repo.git("revert", "--no-edit", "HEAD"); // 0.16.236, the door is back
  for (const fine of ["0.16.234", "0.16.235", "0.16.236"]) assert.equal(deployCheck(repo, fine), null, fine);
});

test("a revert that only puts a dropped check back is refused too", () => {
  const repo = repository();
  repo.commit(`${CONTRACT}/a.cjs`, "read\nrefuse extra fields\nreturn\n"); // 0.16.233
  repo.commit(`${CONTRACT}/a.cjs`, "read\nreturn\n"); // 0.16.234: Tex may now send an extra field
  repo.git("revert", "--no-edit", "HEAD"); // 0.16.235 adds one line and removes none
  assert.match(deployCheck(repo, "0.16.234") ?? "", /takes back/);
  assert.equal(deployCheck(repo, "0.16.233"), null);
});

test("both gateway deploys ask about the versions a commit went back from, and name them on /health", () => {
  for (const file of ["deploy-mcp.yml", "deploy-staging.yml"]) {
    const workflow = readFileSync(join(ROOT, ".github/workflows", file), "utf8");
    assert.match(workflow, /taken_back="\$\(node scripts\/tex-contract\.mjs --taken-back\)"\n +node scripts\/wait-health\.mjs .*--max-contract "\$contract" --not-contract "\$taken_back"/, file);
    assert.match(workflow, /taken_back="\$\(node (\.\.\/\.\.\/)?scripts\/tex-contract\.mjs --taken-back\)"\n +if \[ -n "\$taken_back" \]; then args\+=\(--var "TEX_CONTRACT_TAKEN_BACK:\$\{taken_back\}"\); fi/, `${file} names them on /health`);
  }
});

test("nothing in the repository carries the version or a fingerprint", () => {
  const read = (path) => readFileSync(join(ROOT, "scripts/tex-contract", path), "utf8");
  assert.equal(JSON.parse(read("package.json")).version, "0.0.0", "leave the version at 0.0.0: it is counted when the package is published");
  assert.equal(existsSync(join(ROOT, "scripts/tex-contract/contract.json")), false, "contract.json is retired: delete it");
  const newest = Math.max(...[...read("README.md").matchAll(/Since 0\.16\.(\d+)/g)].map((match) => Number(match[1])));
  assert.ok(newest <= 231, "describe a contract file at the top of that file, not by version in the README");
});

/** Runs one named step's own shell from publish-tex-contract.yml, with `node` and `npm` stubbed on the PATH. */
function publishStep(name, { env = {}, published = [] }) {
  const yaml = readFileSync(join(ROOT, ".github/workflows/publish-tex-contract.yml"), "utf8").split("\n");
  const start = yaml.indexOf(`      - name: ${name}`);
  const run = yaml.indexOf("        run: |", start);
  assert.ok(start !== -1 && run !== -1, `publish-tex-contract.yml has a step "${name}"`);
  const body = [];
  for (const line of yaml.slice(run + 1)) {
    if (line.trim() !== "" && !line.startsWith("          ")) break;
    body.push(line.slice(10));
  }
  const dir = mkdtempSync(join(tmpdir(), "tex-contract-"));
  const stub = (command, text) => {
    writeFileSync(join(dir, command), `#!/usr/bin/env bash\n${text}\n`);
    chmodSync(join(dir, command), 0o755);
  };
  stub("node", 'case "$*" in *--version*) echo 0.16.240;; -p*) echo @supa-media/tex-contract;; esac');
  stub("npm", `case "$2" in ${[...published, "nothing"].map((version) => `*@${version}`).join("|")}) echo there;; *) exit 1;; esac`);
  const output = join(dir, "output");
  writeFileSync(output, "");
  const result = spawnSync("bash", ["-e", "-c", body.join("\n")], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: output, ...env } });
  return { status: result.status, said: result.stdout, output: readFileSync(output, "utf8") };
}

test("the publish workflow publishes the counted version from main only; a dry run may come from any branch", () => {
  const step = (DRY_RUN, GITHUB_REF) => publishStep("Work out the version", { env: { DRY_RUN, GITHUB_REF } });
  const branch = step("false", "refs/heads/work");
  assert.equal(branch.status, 1);
  assert.match(branch.said, /published from main only/);
  assert.equal(branch.output, "");
  for (const allowed of [step("false", "refs/heads/main"), step("true", "refs/heads/work")]) {
    assert.equal(allowed.status, 0);
    assert.equal(allowed.output, "version=0.16.240\n");
  }
});

test("the publish workflow refuses a version the registry already has", () => {
  const step = (published) => publishStep("Refuse a version already published", { env: { VERSION: "0.16.240" }, published });
  assert.equal(step(["0.16.239"]).status, 0);
  const again = step(["0.16.240"]);
  assert.equal(again.status, 1);
  assert.match(again.said, /@supa-media\/tex-contract@0\.16\.240 is already published/);
});
