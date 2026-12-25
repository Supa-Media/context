// Fixture tests for scripts/tex-contract-merge.mjs (SUPA-400 item 2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Where fixture repositories go: the OS temp dir, or this checkout's git dir when temp cannot be written (no inodes). */
function fixtureRoot() {
  if (process.env.TCM_TMP) return process.env.TCM_TMP;
  try { const d = mkdtempSync(join(tmpdir(), "tcm-probe-")); rmSync(d, { recursive: true, force: true }); return tmpdir(); }
  catch { const d = join(execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: HERE, encoding: "utf8" }).trim(), "tcm-fixtures"); mkdirSync(d, { recursive: true }); return d; }
}

function repo() {
  const dir = mkdtempSync(join(fixtureRoot(), "tcm-"));
  const g = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "t");
  mkdirSync(join(dir, "scripts/tex-contract"), { recursive: true });
  mkdirSync(join(dir, "packages/shared/src/texContract"), { recursive: true });
  mkdirSync(join(dir, "packages/shared/src/texShared"), { recursive: true });
  for (const f of ["tex-contract.mjs", "tex-contract-merge.mjs"]) cpSync(join(HERE, f), join(dir, "scripts", f));
  writeFileSync(join(dir, "scripts/tex-contract/package.json"), '{\n  "name": "@supa-media/tex-contract",\n  "version": "0.16.10"\n}\n');
  writeFileSync(join(dir, "packages/shared/src/texContract/a.js"), "export const a = 1;\n");
  writeFileSync(join(dir, "packages/shared/src/texShared/b.js"), "export const b = 1;\n");
  writeFileSync(join(dir, "app.js"), "one\n");
  const hash = () => execFileSync("node", ["-e", "import('./scripts/tex-contract.mjs').then(m => console.log(m.contractHash()))"], { cwd: dir, encoding: "utf8" }).trim();
  writeFileSync(join(dir, "scripts/tex-contract/contract.json"), JSON.stringify({ version: "0.16.10", hash: hash() }, null, 2) + "\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const run = (...a) => spawnSync("node", ["scripts/tex-contract-merge.mjs", ...a], { cwd: dir, encoding: "utf8" });
  const bump = (v) => {
    for (const f of ["package.json", "contract.json"]) {
      const p = join(dir, "scripts/tex-contract", f);
      writeFileSync(p, readFileSync(p, "utf8").replace(/"version": "[^"]*"/, `"version": "${v}"`));
    }
    const p = join(dir, "scripts/tex-contract/contract.json");
    const rec = JSON.parse(readFileSync(p, "utf8")); rec.hash = hash();
    writeFileSync(p, JSON.stringify(rec, null, 2) + "\n");
  };
  return { dir, g, run, bump, hash };
}

test("mechanical rebase with a new contract number keeps the approval", () => {
  const r = repo();
  r.g("checkout", "-qb", "feature");
  writeFileSync(join(r.dir, "packages/shared/src/texContract/a.js"), "export const a = 2;\n");
  r.bump("0.16.11");
  r.g("commit", "-qam", "feature");
  const approved = r.g("rev-parse", "HEAD");
  // another contract change lands on main
  r.g("checkout", "-q", "main");
  writeFileSync(join(r.dir, "packages/shared/src/texShared/b.js"), "export const b = 3;\n");
  r.bump("0.16.11");
  r.g("commit", "-qam", "other contract");
  writeFileSync(join(r.dir, "app.js"), "two\n");
  r.g("commit", "-qam", "unrelated main");
  // feature takes main in and re-bumps
  r.g("checkout", "-q", "feature");
  const m = spawnSync("git", ["merge", "-q", "main"], { cwd: r.dir, encoding: "utf8" });
  if (m.status !== 0) { r.g("checkout", "--theirs", "scripts/tex-contract/package.json", "scripts/tex-contract/contract.json"); }
  const a = r.run("assign", "--onto", "main");
  assert.equal(a.status, 0, a.stderr);
  r.g("add", "-A"); r.g("commit", "-qm", "merge main and renumber", "--allow-empty");
  const head = r.g("rev-parse", "HEAD");
  const v = JSON.parse(readFileSync(join(r.dir, "scripts/tex-contract/package.json"), "utf8")).version;
  assert.equal(v, "0.16.12");
  const c = r.run("carries", "--approved", approved, "--head", head, "--main", "main");
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const check = spawnSync("node", ["scripts/tex-contract.mjs"], { cwd: r.dir, encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
});

test("a real change after approval does not keep the approval", () => {
  const r = repo();
  r.g("checkout", "-qb", "feature");
  writeFileSync(join(r.dir, "app.js"), "feature\n");
  r.g("commit", "-qam", "feature");
  const approved = r.g("rev-parse", "HEAD");
  r.g("checkout", "-q", "main");
  writeFileSync(join(r.dir, "other.js"), "main\n");
  r.g("add", "-A"); r.g("commit", "-qm", "main moves");
  r.g("checkout", "-q", "feature");
  r.g("merge", "-q", "main", "-m", "merge main");
  writeFileSync(join(r.dir, "app.js"), "feature changed\n");
  r.g("commit", "-qam", "extra edit");
  const c = r.run("carries", "--approved", approved, "--head", "HEAD", "--main", "main");
  assert.equal(c.status, 1, c.stdout);
  assert.match(c.stdout, /app\.js/);
});

test("a contract source edit after approval does not keep the approval", () => {
  const r = repo();
  r.g("checkout", "-qb", "feature");
  writeFileSync(join(r.dir, "packages/shared/src/texContract/a.js"), "export const a = 2;\n");
  r.bump("0.16.11");
  r.g("commit", "-qam", "feature");
  const approved = r.g("rev-parse", "HEAD");
  writeFileSync(join(r.dir, "packages/shared/src/texContract/a.js"), "export const a = 4;\n");
  r.bump("0.16.11");
  r.g("commit", "-qam", "edit contract");
  const c = r.run("carries", "--approved", approved, "--head", "HEAD", "--main", "main");
  assert.equal(c.status, 1, c.stdout);
});

test("assign leaves an unchanged contract alone", () => {
  const r = repo();
  const a = r.run("assign", "--onto", "main");
  assert.equal(a.status, 0);
  assert.match(a.stdout, /unchanged/);
});

test("assign writes the next number after main and records the hash", () => {
  const r = repo();
  r.g("checkout", "-qb", "feature");
  writeFileSync(join(r.dir, "packages/shared/src/texContract/a.js"), "export const a = 5;\n");
  r.bump("0.16.40");
  r.g("commit", "-qam", "feature picks a number by hand");
  const a = r.run("assign", "--onto", "main");
  assert.equal(a.status, 0, a.stderr);
  const pkg = JSON.parse(readFileSync(join(r.dir, "scripts/tex-contract/package.json"), "utf8"));
  const rec = JSON.parse(readFileSync(join(r.dir, "scripts/tex-contract/contract.json"), "utf8"));
  assert.equal(pkg.version, "0.16.11");
  assert.equal(rec.version, "0.16.11");
  assert.equal(rec.hash, r.hash());
  const check = spawnSync("node", ["scripts/tex-contract.mjs"], { cwd: r.dir, encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
});

test("a mechanical rebase onto main with a new contract number keeps the approval", () => {
  const r = repo();
  r.g("checkout", "-qb", "feature");
  writeFileSync(join(r.dir, "packages/shared/src/texContract/a.js"), "export const a = 2;\n");
  r.bump("0.16.11");
  r.g("commit", "-qam", "feature");
  const approved = r.g("rev-parse", "HEAD");
  r.g("checkout", "-q", "main");
  writeFileSync(join(r.dir, "packages/shared/src/texShared/b.js"), "export const b = 3;\n");
  r.bump("0.16.11");
  r.g("commit", "-qam", "other contract");
  r.g("checkout", "-q", "feature");
  const rb = spawnSync("git", ["rebase", "main"], { cwd: r.dir, encoding: "utf8" });
  if (rb.status !== 0) {
    spawnSync("git", ["checkout", "--theirs", "scripts/tex-contract/package.json", "scripts/tex-contract/contract.json"], { cwd: r.dir });
    r.g("add", "-A");
    execFileSync("git", ["-c", "core.editor=true", "rebase", "--continue"], { cwd: r.dir, encoding: "utf8" });
  }
  const a = r.run("assign", "--onto", "main");
  assert.equal(a.status, 0, a.stderr);
  r.g("commit", "-qam", "assign the contract number", "--allow-empty");
  const c = r.run("carries", "--approved", approved, "--head", "HEAD", "--main", "main");
  assert.equal(c.status, 0, c.stdout + c.stderr);
});

test("carries with a missing or unknown commit exits 2", () => {
  const r = repo();
  assert.equal(r.run("carries", "--head", "HEAD").status, 2);
  assert.equal(r.run("carries", "--approved", "nope", "--head", "HEAD", "--main", "main").status, 2);
});

test("a change to another field of a number file does not keep the approval", () => {
  const r = repo();
  r.g("checkout", "-qb", "feature");
  writeFileSync(join(r.dir, "packages/shared/src/texContract/a.js"), "export const a = 2;\n");
  r.bump("0.16.11");
  r.g("commit", "-qam", "feature");
  const approved = r.g("rev-parse", "HEAD");
  const p = join(r.dir, "scripts/tex-contract/package.json");
  writeFileSync(p, readFileSync(p, "utf8").replace('"license": "MIT"', '"license": "MIT"'));
  const pkg = JSON.parse(readFileSync(p, "utf8"));
  pkg.description = "changed";
  writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
  r.g("commit", "-qam", "edit manifest");
  const c = r.run("carries", "--approved", approved, "--head", "HEAD", "--main", "main");
  assert.equal(c.status, 1, c.stdout);
});
