// SUPA-501 PR1: the ownership walk does not chmod through a symlink swapped in after discovery.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groupWritableOwned } from "../src/worktrees.mjs";

function sandbox(t) {
  const base = mkdtempSync(join(tmpdir(), "helper-worktrees-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const work = join(base, "work");
  mkdirSync(work);
  return { base, work };
}

test("the ownership walk does not chmod through a symlink swapped after discovery", async (t) => {
  const { base } = sandbox(t);
  const target = join(base, "config");
  writeFileSync(target, "secret\n");
  chmodSync(target, 0o600);
  const root = join(base, "tree");
  const victim = join(root, "entry");
  mkdirSync(root);
  writeFileSync(victim, "x\n");
  chmodSync(victim, 0o644);
  const realChmod = execFileSync("which", ["chmod"], { encoding: "utf8", env: { ...process.env } }).trim();
  const bin = join(base, "bin");
  const log = join(base, "chmod.log");
  mkdirSync(bin);
  writeFileSync(join(bin, "chmod"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nlast=""; for a in "$@"; do last="$a"; done\nif [ "$last" = ${JSON.stringify(victim)} ] && [ -e "$last" ] && [ ! -L "$last" ]; then mv "$last" "$last.real"; ln -s ${JSON.stringify(target)} "$last"; fi\nexec ${JSON.stringify(realChmod)} "$@"\n`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = bin + ":" + oldPath;
  t.after(() => { process.env.PATH = oldPath; });
  assert.equal(await groupWritableOwned(root), true);
  assert.equal(statSync(target).mode & 0o077, 0, "the symlink target stays private");
  assert.match(readFileSync(log, "utf8"), /-h u\+rwX,g\+rwX/);
});
