import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { makeKeys, open, seal } from "./seal.mjs";

const mine = makeKeys();
const plain = Buffer.from("PK the whole app, which nobody else may read ".repeat(200));
const here = fileURLToPath(new URL(".", import.meta.url));
const workflow = readFileSync(join(here, "../../../.github/workflows/sign-desktop-tauri-preview.yml"), "utf8");

test("only the key it was sealed to opens it", () => {
  const sealed = seal(mine.publicLine, plain);
  assert.deepEqual(open(mine.privateLine, sealed), plain);
  assert.ok(!sealed.includes(plain.subarray(0, 24)));
  assert.throws(() => open(makeKeys().privateLine, sealed));
});

test("a changed or cut file does not open", () => {
  const sealed = seal(mine.publicLine, plain);
  for (const at of [0, 20, 400, 420, sealed.length - 1]) {
    const changed = Buffer.from(sealed);
    changed[at] ^= 1;
    assert.throws(() => open(mine.privateLine, changed), `byte ${at}`);
  }
  assert.throws(() => open(mine.privateLine, sealed.subarray(0, -1)));
});

test("with no key, or a weak one, nothing is written", () => {
  const folder = mkdtempSync(join(tmpdir(), "seal-"));
  const file = join(folder, "app.zip");
  writeFileSync(file, plain);
  const weak = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const curve = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "der" }).toString("base64");
  for (const key of ["", " ", "not a key", weak, curve, mine.privateLine]) {
    for (const args of [["check", key], ["seal", key, file]]) assert.equal(spawnSync("node", [join(here, "seal.mjs"), ...args]).status, 1, key.slice(0, 12));
  }
  assert.ok(!existsSync(`${file}.sealed`));
});

test("as the workflow uses it", () => {
  const folder = mkdtempSync(join(tmpdir(), "seal-"));
  const run = (...args) => execFileSync("node", [join(here, "seal.mjs"), ...args]);
  run("keys", join(folder, "keys"));
  assert.equal(statSync(join(folder, "keys/private.txt")).mode & 0o077, 0);
  writeFileSync(join(folder, "app.tar"), plain);
  run("seal", readFileSync(join(folder, "keys/public.txt"), "utf8"), join(folder, "app.tar"));
  run("open", join(folder, "keys/private.txt"), join(folder, "app.tar.sealed"), join(folder, "back.tar"));
  assert.deepEqual(readFileSync(join(folder, "back.tar")), plain);
});

test("the preview's workflow attaches sealed files and public keys, and nothing else", () => {
  const uploads = workflow.split("- uses: actions/upload-artifact@").slice(1).map((step) => /\n\s+path: (.+)/.exec(step)?.[1]);
  assert.equal(uploads.length, 3);
  for (const path of uploads) assert.match(path, /^\$\{\{ runner\.temp \}\}\/(handoff\/public\.txt|[\w-]+\.(tar|zip)\.sealed)$/);
  assert.doesNotMatch(workflow, /actions\/cache|rust-cache|gh release/);
});
