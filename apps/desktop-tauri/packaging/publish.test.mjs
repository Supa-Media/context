/**
 * What `publish.sh` refuses, against a pretend GitHub. The good run is asked
 * first, so a refusal is about the one thing each case changes.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./publish.sh", import.meta.url));
const MAC = ["Context-0.2.99-arm64-mac.zip", "Context-0.2.99-mac.zip", "Context-mac-arm64.dmg", "Context-mac-x64.dmg"];
const LINUX = ["Context-linux-amd64.deb", "Context-linux-arm64.AppImage", "Context-linux-arm64.deb", "Context-linux-x86_64.AppImage"];

const good = {
  path: ".github/workflows/deploy-desktop.yml@refs/heads/main",
  event: "workflow_dispatch",
  conclusion: "success",
  head_branch: "main",
  head_sha: "a".repeat(40),
  compare: "behind",
};

function publish(change = {}, { sums = (text) => text } = {}) {
  const work = mkdtempSync(join(tmpdir(), "publish-"));
  const run = { ...good, ...change };
  const tool = (name, body) => writeFileSync(join(work, "bin", name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  for (const folder of ["bin", "made"]) mkdirSync(join(work, folder));
  for (const name of [...MAC, ...LINUX]) writeFileSync(join(work, "made", name), name);
  const checked = MAC.map((name) => `${createHash("sha256").update(name).digest("hex")}  ./${name}\n`).join("");
  writeFileSync(join(work, "sums"), sums(checked));
  const fields = Object.entries(run).filter(([name]) => name !== "compare");
  tool(
    "gh",
    `case "$*" in
      *compare/main*) echo "${run.compare}" ;;
      ${fields.map(([name, value]) => `*"--jq .${name}") echo "${value}" ;;`).join("\n      ")}
      "run download"*) while [ "$1" != --dir ]; do shift; done; mkdir -p "$2"; cp "${work}"/made/* "$2" ;;
      "release create"*) touch "${work}/published" ;;
      *) echo "not expected: $*" >&2; exit 1 ;;
    esac`,
  );
  tool("git", `echo "0 refs/tags/v0.2.4"`);
  tool("dpkg-deb", "echo 0.2.99");
  tool("curl", `echo "version: 0.2.99"`);
  const env = { ...process.env, PATH: `${join(work, "bin")}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GH_TOKEN: "none", MAC_SUMS: join(work, "sums"), DRY_RUN: "" };
  const { status, stdout, stderr } = spawnSync("bash", [SCRIPT, "1"], { env, encoding: "utf8" });
  const published = existsSync(join(work, "published"));
  rmSync(work, { recursive: true });
  return { ok: status === 0, published, said: stdout + stderr };
}

test("publishes a run of main whose Mac files were checked", { skip: process.platform !== "linux" }, () => {
  const { ok, published, said } = publish();
  assert.ok(ok && published, said);
});

const refused = {
  "another branch's run": [{ head_branch: "claude/something" }, /not made from main/],
  "a commit that never reached main": [{ compare: "ahead" }, /not on main/],
  "a commit beside main": [{ compare: "diverged" }, /not on main/],
  "another workflow": [{ path: ".github/workflows/ci.yml@refs/heads/main" }, /not Deploy Desktop/],
  "a run that failed": [{ conclusion: "failure" }, /did not succeed/],
  "Mac files nobody checked": [{}, /signature was checked/, { sums: () => "" }],
  "a Mac file that is not the checked one": [{}, /signature was checked/, { sums: (text) => text.replace(/^./, (one) => (one === "0" ? "1" : "0")) }],
};
for (const [what, [change, why, more]] of Object.entries(refused)) {
  test(`refuses ${what}`, { skip: process.platform !== "linux" }, () => {
    const { ok, published, said } = publish(change, more);
    assert.ok(!ok && !published, said);
    assert.match(said, why);
  });
}
