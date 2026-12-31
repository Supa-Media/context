#!/usr/bin/env node
/**
 * `node --test scripts/check-workflow-yaml.test.mjs`: proves what the YAML guard
 * does where python3 has no PyYAML (or is missing), and that a python3 failure
 * of any other kind fails the guard.
 *
 * The Node fallback needs the `yaml` package from `pnpm install`. The
 * fast-guards job installs nothing ("these guards use only Node built-ins"), so
 * there the fallback cannot load and the guard must fail closed, which the first
 * two cases check. Where the package is installed, they check the guard passes.
 *
 * Each case puts a fake `python3` first on PATH (or no python3 at all) and runs
 * the whole guard over the repo's workflow files.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const GUARD = join(REPO, "scripts/check-workflow-yaml.mjs");

// The same resolution the guard uses: the `yaml` package from scripts/.
const yamlInstalled = (() => {
  try {
    createRequire(GUARD)("yaml");
    return true;
  } catch {
    return false;
  }
})();

/** Runs `body` with a directory as PATH, then removes it, even when `body` throws. */
function withBin(pythonBody, body) {
  const dir = mkdtempSync(join(tmpdir(), "yaml-guard-bin-"));
  try {
    if (pythonBody === null) {
      symlinkSync(process.execPath, join(dir, "node"));
    } else {
      writeFileSync(join(dir, "python3"), `#!/bin/sh\n${pythonBody}\n`);
      chmodSync(join(dir, "python3"), 0o755);
    }
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runGuard(path) {
  const result = spawnSync(process.execPath, [GUARD], { cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, PATH: path } });
  return { status: result.status, output: result.stdout + result.stderr };
}

const NO_PYYAML = `echo "ModuleNotFoundError: No module named 'yaml'" >&2\nexit 1`;

test("python3 without PyYAML: the Node fallback is taken, and it passes where yaml is installed", () =>
  withBin(NO_PYYAML, (dir) => {
    const { status, output } = runGuard(dir);
    if (yamlInstalled) {
      assert.equal(status, 0, output);
      assert.match(output, /^OK — \d+ workflow files parse/m);
    } else {
      // Not installed (the fast-guards job): the fallback says so, and the guard fails closed.
      assert.equal(status, 1, output);
      assert.match(output, /python3 has no PyYAML \(or is missing\) and the `yaml` package is not installed/);
    }
  }));

test("no python3 on the machine: the same fallback, with the same two outcomes", () =>
  withBin(null, (dir) => {
    const { status, output } = runGuard(dir);
    if (yamlInstalled) {
      assert.equal(status, 0, output);
      assert.match(output, /^OK — \d+ workflow files parse/m);
    } else {
      assert.equal(status, 1, output);
      assert.match(output, /the `yaml` package is not installed/);
    }
  }));

test("python3 failing for any other reason fails every file, and does not fall back", () =>
  withBin(`echo "Traceback: something else broke" >&2\nexit 1`, (dir) => {
    const { status, output } = runGuard(dir);
    assert.equal(status, 1, output);
    assert.match(output, /could not run the YAML parser: Traceback: something else broke/);
    assert.doesNotMatch(output, /^OK — /m);
  }));
