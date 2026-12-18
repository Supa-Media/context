/**
 * The `preview: clean-urls` label switch (SUPA-233) in `.github/workflows/preview-build.yml` and
 * `.github/workflows/deploy-preview.yml`, run as the workflows run it.
 *
 * Both steps read the pull request's labels with `gh api` and write `clean_urls=on` only when the exact label is
 * present; anything else (no label, a look-alike label) must write `off`, because on is a flag-on preview that
 * production never sees. The label-reading block is extracted from each workflow and run with a stub `gh` on PATH, so
 * this tests the workflows' text rather than a copy of it. Every value here is obviously fake.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const WORKFLOWS = [".github/workflows/preview-build.yml", ".github/workflows/deploy-preview.yml"];

/** The `if gh api ... fi` label block of a workflow, dedented. */
function labelBlock(workflow) {
  const lines = read(workflow).split("\n");
  const start = lines.findIndex((line) => line.includes("grep -qxF 'preview: clean-urls'"));
  assert.notEqual(start, -1, `${workflow} must read the preview: clean-urls label`);
  let end = start;
  while (lines[end].trim() !== "fi") end += 1;
  const indent = lines[start].length - lines[start].trimStart().length;
  return lines.slice(start, end + 1).map((line) => line.slice(indent)).join("\n");
}

/** The block run with a stub `gh` that answers the pull request's label names; returns what it wrote as output. */
function run(workflow, labels) {
  const dir = mkdtempSync(join(tmpdir(), "clean-urls-label-"));
  const gh = join(dir, "gh");
  writeFileSync(gh, ['#!/usr/bin/env bash', 'case "$*" in', '  *"pulls/12"*"--jq"*) printf "%s" "$LABELS";;', '  *) echo "unexpected gh $*" >&2; exit 1;;', "esac"].join("\n"), "utf8");
  chmodSync(gh, 0o755);
  const script = join(dir, "block.sh");
  writeFileSync(script, `set -euo pipefail\npr=12\n${labelBlock(workflow)}\n`, "utf8");
  const output = join(dir, "output");
  writeFileSync(output, "");
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "owner/repo", GITHUB_OUTPUT: output, LABELS: labels };
  execFileSync("bash", [script], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
  return readFileSync(output, "utf8").trim();
}

for (const workflow of WORKFLOWS) {
  test(`${workflow}: the exact label turns clean URLs on for that preview`, () => {
    assert.equal(run(workflow, "documentation\npreview: clean-urls\n"), "clean_urls=on");
  });
  test(`${workflow}: no label leaves clean URLs off`, () => {
    assert.equal(run(workflow, ""), "clean_urls=off");
    assert.equal(run(workflow, "documentation\n"), "clean_urls=off");
  });
  test(`${workflow}: a look-alike label does not count`, () => {
    assert.equal(run(workflow, "preview: clean-urls-later\nx preview: clean-urls\n"), "clean_urls=off");
  });
}

test("the build and the router deploy read the same switch and pass it through env", () => {
  const build = read(WORKFLOWS[0]);
  const deploy = read(WORKFLOWS[1]);
  assert.match(build, /EXPO_PUBLIC_CLEAN_URLS="\$CLEAN_URLS_MODE"/);
  assert.match(deploy, /--var "CLEAN_URLS:\$CLEAN_URLS"/);
  assert.match(deploy, /CLEAN_URLS: \$\{\{ needs\.resolve\.outputs\.clean_urls == 'on' && 'on' \|\| 'off' \}\}/);
});
