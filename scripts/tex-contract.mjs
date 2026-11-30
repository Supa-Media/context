#!/usr/bin/env node
/**
 * THE CONTRACT TEX PINS: `@supa-media/tex-contract` (`docs/decisions/texting-assistant/tex-service.md`, "How the
 * shared contract reaches Tex").
 *
 * The package is `packages/shared/src/texContract` and `packages/shared/src/texShared`, exactly as Context's gateway
 * imports them, with the manifest in `scripts/tex-contract/`. Context reads the source; Tex, in its own repository,
 * pins a published version. So a published version must mean one set of bytes, and the source must never drift from
 * what its version says:
 *
 *   `scripts/tex-contract/contract.json` records the version and a hash of every file in the two folders. A change to
 *   either folder fails this check until the version in `scripts/tex-contract/package.json` is bumped and
 *   `--write` records the new hash, so every contract change is a new version Tex can choose to take.
 *
 *   node scripts/tex-contract.mjs             check the source against the recorded version and hash
 *   node scripts/tex-contract.mjs --write     record the hash for the version in package.json (refuses an unbumped change)
 *   node scripts/tex-contract.mjs --pack DIR  lay the package out in DIR, an empty folder, as `npm publish` takes it
 *   node scripts/tex-contract.mjs --self-test
 *
 * Publishing is `publish-tex-contract.yml`, by hand, as for every package this repository ships.
 */

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FOLDERS = ["texContract", "texShared"];
const SOURCE = join(ROOT, "packages/shared/src");
const MANIFEST = join(ROOT, "scripts/tex-contract");

/** Every file of the two folders, as `folder/…` paths, sorted. */
export function contractFiles(source = SOURCE) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) out.push(relative(source, path).split("\\").join("/"));
    }
  };
  for (const folder of FOLDERS) walk(join(source, folder));
  return out.sort();
}

/** One hash over every file's path and bytes. */
export function contractHash(source = SOURCE) {
  const hash = createHash("sha256");
  for (const file of contractFiles(source)) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(join(source, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** What is wrong with the recorded state, or null. */
export function verdict({ version, recorded, hash }) {
  if (recorded.hash === hash && recorded.version === version) return null;
  if (recorded.hash === hash) return `scripts/tex-contract/package.json says ${version}, but contract.json records ${recorded.version}. Run node scripts/tex-contract.mjs --write.`;
  if (recorded.version === version) {
    return `The contract changed (packages/shared/src/texContract or texShared) but its version is still ${version}. Bump the version in scripts/tex-contract/package.json, then run node scripts/tex-contract.mjs --write.`;
  }
  return `The contract changed and its version is now ${version}: run node scripts/tex-contract.mjs --write to record it.`;
}

function selfTest() {
  const cases = [
    [{ version: "0.1.0", recorded: { version: "0.1.0", hash: "a" }, hash: "a" }, false],
    [{ version: "0.1.0", recorded: { version: "0.1.0", hash: "a" }, hash: "b" }, true],
    [{ version: "0.1.1", recorded: { version: "0.1.0", hash: "a" }, hash: "b" }, true],
    [{ version: "0.1.1", recorded: { version: "0.1.0", hash: "a" }, hash: "a" }, true],
  ];
  for (const [input, fails] of cases) {
    if ((verdict(input) !== null) !== fails) throw new Error(`self-test: ${JSON.stringify(input)} should ${fails ? "fail" : "pass"}`);
  }
  console.log("tex-contract self-test passed");
}

function pack(dir) {
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`${dir} is not empty`);
  mkdirSync(dir, { recursive: true });
  for (const folder of FOLDERS) cpSync(join(SOURCE, folder), join(dir, folder), { recursive: true });
  for (const file of ["package.json", "README.md"]) cpSync(join(MANIFEST, file), join(dir, file));
  cpSync(join(ROOT, "LICENSE"), join(dir, "LICENSE"));
  console.log(`Packed ${readJson(join(MANIFEST, "package.json")).name} into ${dir}: ${contractFiles(dir).length} files.`);
}

function main(argv) {
  if (argv.includes("--self-test")) return selfTest();
  const at = argv.indexOf("--pack");
  if (at !== -1) return pack(argv[at + 1]);
  const version = readJson(join(MANIFEST, "package.json")).version;
  const recordedPath = join(MANIFEST, "contract.json");
  const recorded = readJson(recordedPath);
  const hash = contractHash();
  if (argv.includes("--write")) {
    if (recorded.version === version && recorded.hash !== hash && recorded.hash !== "") {
      console.error(verdict({ version, recorded, hash }));
      process.exit(1);
    }
    writeFileSync(recordedPath, `${JSON.stringify({ version, hash }, null, 2)}\n`);
    console.log(`Recorded @supa-media/tex-contract ${version}: ${hash.slice(0, 12)}.`);
    return;
  }
  const wrong = verdict({ version, recorded, hash });
  if (wrong !== null) {
    console.error(wrong);
    process.exit(1);
  }
  console.log(`OK: the contract is @supa-media/tex-contract ${version} (${contractFiles().length} files, ${hash.slice(0, 12)}).`);
}

if (process.argv[1] && statSync(process.argv[1]).isFile() && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
