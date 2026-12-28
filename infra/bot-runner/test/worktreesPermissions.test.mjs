// SUPA-501 PR1: the ownership walk verifies directory/file identity before chmod and fails on mismatch or error.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groupWritableOwned } from "../src/worktrees.mjs";

function sandbox(t) {
  const base = mkdtempSync(join(tmpdir(), "worktrees-perm-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return { base };
}

function withHook(t, base, hookBody, env) {
  const hook = join(base, "swap-hook.cjs");
  writeFileSync(hook, hookBody);
  const kept = new Map([["NODE_OPTIONS", process.env.NODE_OPTIONS]]);
  process.env.NODE_OPTIONS = `${kept.get("NODE_OPTIONS") ?? ""} --require ${hook}`.trim();
  for (const [key, value] of Object.entries(env)) {
    kept.set(key, process.env[key]);
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of kept) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("the ownership walk refuses a nested directory swapped to a symlink after discovery", async (t) => {
  const { base } = sandbox(t);
  const target = join(base, "outside");
  mkdirSync(target);
  const secret = join(target, "file");
  writeFileSync(secret, "secret\n");
  chmodSync(secret, 0o600);
  const root = join(base, "tree");
  mkdirSync(join(root, "a", "b"), { recursive: true });
  writeFileSync(join(root, "a", "b", "file"), "x\n");
  withHook(t, base, `const fs = require("node:fs");
const swap = process.env.SUPA_SWAP;
const lstat = fs.lstatSync;
let done = false;
fs.lstatSync = function (p, ...rest) {
  const st = lstat.call(fs, p, ...rest);
  if (!done && p === swap && st.isDirectory()) {
    done = true;
    fs.renameSync(p, p + ".real");
    fs.symlinkSync(process.env.SUPA_TARGET, p, "dir");
  }
  return st;
};
`, { SUPA_SWAP: "b", SUPA_TARGET: target });
  assert.equal(await groupWritableOwned(root), false, "a swapped directory fails the walk");
  assert.equal(statSync(secret).mode & 0o077, 0, "the swapped directory target stays private");
  assert.equal(statSync(join(root, "a", "b.real", "file")).mode & 0o020, 0, "the real directory's child was not chmodded");
});

test("the ownership walk refuses a root swapped to a symlink after its lstat", async (t) => {
  const { base } = sandbox(t);
  const target = join(base, "outside");
  mkdirSync(target);
  const secret = join(target, "file");
  writeFileSync(secret, "secret\n");
  chmodSync(secret, 0o600);
  const root = join(base, "tree");
  mkdirSync(root);
  writeFileSync(join(root, "file"), "x\n");
  withHook(t, base, `const fs = require("node:fs");
const swap = process.env.SUPA_SWAP;
const chdir = process.chdir;
let done = false;
process.chdir = function (p) {
  if (!done && p === swap) {
    done = true;
    fs.renameSync(p, p + ".real");
    fs.symlinkSync(process.env.SUPA_TARGET, p, "dir");
  }
  return chdir.call(process, p);
};
`, { SUPA_SWAP: root, SUPA_TARGET: target });
  assert.equal(await groupWritableOwned(root), false, "a swapped root fails the walk");
  assert.equal(statSync(secret).mode & 0o077, 0, "the swapped root target stays private");
  assert.equal(statSync(join(root + ".real", "file")).mode & 0o020, 0, "the real root's child was not chmodded");
});

test("the ownership walk refuses a file swapped to a symlink before open", async (t) => {
  const { base } = sandbox(t);
  const target = join(base, "outside");
  mkdirSync(target);
  const secret = join(target, "file");
  writeFileSync(secret, "secret\n");
  chmodSync(secret, 0o600);
  const root = join(base, "tree");
  mkdirSync(root);
  writeFileSync(join(root, "entry"), "x\n");
  withHook(t, base, `const fs = require("node:fs");
const swap = process.env.SUPA_SWAP;
const open = fs.openSync;
let done = false;
fs.openSync = function (p, ...rest) {
  if (!done && p === swap) {
    done = true;
    fs.renameSync(p, p + ".real");
    fs.symlinkSync(process.env.SUPA_TARGET, p);
  }
  return open.call(fs, p, ...rest);
};
`, { SUPA_SWAP: "entry", SUPA_TARGET: secret });
  assert.equal(await groupWritableOwned(root), false, "a swapped final file fails the walk");
  assert.equal(statSync(secret).mode & 0o077, 0, "the swapped file target stays private");
  assert.equal(statSync(join(root, "entry.real")).mode & 0o020, 0, "the real file was not chmodded");
});

test("the ownership walk skips an entry that vanishes after discovery", async (t) => {
  const { base } = sandbox(t);
  const root = join(base, "tree");
  mkdirSync(root);
  writeFileSync(join(root, "keep"), "keep\n");
  writeFileSync(join(root, "vanish"), "gone\n");
  withHook(t, base, `const fs = require("node:fs");
const swap = process.env.SUPA_SWAP;
const lstat = fs.lstatSync;
let done = false;
fs.lstatSync = function (p, ...rest) {
  const st = lstat.call(fs, p, ...rest);
  if (!done && p === swap) {
    done = true;
    fs.unlinkSync(p);
  }
  return st;
};
`, { SUPA_SWAP: "vanish" });
  assert.equal(await groupWritableOwned(root), true, "a vanished entry is skipped");
  assert.equal(existsSync(join(root, "vanish")), false);
  assert.ok((statSync(join(root, "keep")).mode & 0o020) !== 0, "the remaining file is chmodded");
});

test("a directory chmod failure fails the ownership walk", async (t) => {
  const { base } = sandbox(t);
  const root = join(base, "tree");
  mkdirSync(root);
  writeFileSync(join(root, "keep"), "keep\n");
  withHook(t, base, `const fs = require("node:fs");
const chmod = fs.chmodSync;
fs.chmodSync = function (p, ...rest) {
  if (p === ".") {
    const error = new Error("EACCES");
    error.code = "EACCES";
    throw error;
  }
  return chmod.call(fs, p, ...rest);
};
`, {});
  assert.equal(await groupWritableOwned(root), false, "a chmod error propagates");
});

test("a file open failure fails the ownership walk", async (t) => {
  const { base } = sandbox(t);
  const root = join(base, "tree");
  mkdirSync(root);
  writeFileSync(join(root, "entry"), "x\n");
  withHook(t, base, `const fs = require("node:fs");
const open = fs.openSync;
fs.openSync = function (p, ...rest) {
  if (p === "entry") {
    const error = new Error("EACCES");
    error.code = "EACCES";
    throw error;
  }
  return open.call(fs, p, ...rest);
};
`, {});
  assert.equal(await groupWritableOwned(root), false, "an open error propagates");
});
