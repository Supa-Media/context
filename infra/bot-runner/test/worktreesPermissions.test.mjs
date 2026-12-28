// SUPA-501 PR1: the ownership walk never chmods through a symlink or a swapped parent directory.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groupWritableOwned } from "../src/worktrees.mjs";

function sandbox(t) {
  const base = mkdtempSync(join(tmpdir(), "worktrees-perm-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return { base };
}

function withSyncSwap(t, base, hookBody) {
  const hook = join(base, "swap-hook.cjs");
  writeFileSync(hook, hookBody);
  const kept = {
    NODE_OPTIONS: process.env.NODE_OPTIONS,
    SWAP: process.env.SUPA_CHMOD_SWAP,
    TARGET: process.env.SUPA_CHMOD_TARGET,
  };
  process.env.NODE_OPTIONS = `${kept.NODE_OPTIONS ?? ""} --require ${hook}`.trim();
  process.env.SUPA_CHMOD_SWAP = "sub";
  process.env.SUPA_CHMOD_TARGET = join(base, "outside");
  t.after(() => {
    for (const [key, value] of [["NODE_OPTIONS", kept.NODE_OPTIONS], ["SUPA_CHMOD_SWAP", kept.SWAP], ["SUPA_CHMOD_TARGET", kept.TARGET]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("the ownership walk does not chmod through a parent symlink swapped after discovery", async (t) => {
  const { base } = sandbox(t);
  const target = join(base, "outside");
  mkdirSync(target);
  const secret = join(target, "file");
  writeFileSync(secret, "secret\n");
  chmodSync(secret, 0o600);
  const root = join(base, "tree");
  mkdirSync(join(root, "sub"), { recursive: true });
  writeFileSync(join(root, "sub", "file"), "x\n");
  withSyncSwap(t, base, `const fs = require("node:fs");\nconst swap = process.env.SUPA_CHMOD_SWAP;\nconst lstat = fs.lstatSync;\nlet done = false;\nfs.lstatSync = function (p, ...rest) {\n  const st = lstat.call(fs, p, ...rest);\n  if (!done && p === swap && st.isDirectory()) {\n    done = true;\n    fs.renameSync(p, p + ".real");\n    fs.symlinkSync(process.env.SUPA_CHMOD_TARGET, p, "dir");\n  }\n  return st;\n};\n`);
  assert.equal(await groupWritableOwned(root), false, "a swapped parent fails the walk");
  assert.equal(statSync(secret).mode & 0o077, 0, "the swapped parent target stays private");
  assert.equal(statSync(join(root, "sub.real", "file")).mode & 0o020, 0, "the real directory's child was not chmodded");
});

test("the ownership walk does not chmod a file swapped for a symlink after discovery", async (t) => {
  const { base } = sandbox(t);
  const target = join(base, "outside");
  mkdirSync(target);
  const secret = join(target, "file");
  writeFileSync(secret, "secret\n");
  chmodSync(secret, 0o600);
  const root = join(base, "tree");
  mkdirSync(root);
  const victim = join(root, "sub");
  writeFileSync(victim, "x\n");
  chmodSync(victim, 0o644);
  withSyncSwap(t, base, `const fs = require("node:fs");\nconst swap = process.env.SUPA_CHMOD_SWAP;\nconst open = fs.openSync;\nlet done = false;\nfs.openSync = function (p, ...rest) {\n  if (!done && p === swap) {\n    done = true;\n    fs.renameSync(p, p + ".real");\n    fs.symlinkSync(process.env.SUPA_CHMOD_TARGET + "/file", p);\n  }\n  return open.call(fs, p, ...rest);\n};\n`);
  assert.equal(await groupWritableOwned(root), true, "a swapped file is skipped like any other symlink");
  assert.equal(statSync(secret).mode & 0o077, 0, "the swapped file target stays private");
});
