#!/usr/bin/env node
/**
 * EACH APP'S PART OF THE TEX CONTRACT: its actions and how an assistant's call becomes one.
 *
 * An app keeps them in its own package (`actions.cjs` and `contract.cjs`). Tex installs `@supa-media/tex-contract`,
 * which is two folders of `packages/shared/src` and nothing else (`tex-contract.mjs`), so this copies them into
 * `texContract/apps/<app>/`, word for word but for the import paths, with an index of the apps there are. An app that
 * is deleted leaves the contract with it (`without-app.mjs`).
 *
 *   node scripts/app-contracts.mjs            fail when the copies are not what the packages say
 *   node scripts/app-contracts.mjs --write    write them
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const COPIES = "packages/shared/src/texContract/apps";
const FILES = ["actions.cjs", "contract.cjs"];
/** The one way a copied file may import, and what: its own actions, and the readings Tex already takes. */
const IMPORT = /\brequire\("(?:\.\/actions\.cjs|\.\.\/shared\/src\/texShared\/[\w-]+\.cjs)"\)/g;

const made = (from) => `// Written by scripts/app-contracts.mjs from ${from}. Change it there.\n`;

function copied(source, from) {
  // Comments aside, no other mention of `require` or `import` is left once the allowed ones are out.
  const left = source.replace(IMPORT, "").replace(/^\s*\/\/.*$/gm, "").match(/^.*\b(?:require|import)\b.*$/m);
  if (left) throw new Error(`${from}: "${left[0].trim()}" may import something Tex's copy of the contract would not have`);
  return source.replace(/^"use strict";\n/, (line) => line + made(from)).replaceAll('"../shared/src/texShared/', '"../../../texShared/');
}

/** Every copy, as `{path below COPIES: text}`. */
export function appContracts(root = ROOT) {
  const packages = join(root, "packages");
  const apps = readdirSync(packages).sort().filter((app) => existsSync(join(packages, app, "contract.cjs")));
  const out = {};
  for (const app of apps) {
    for (const file of FILES) out[`${app}/${file}`] = copied(readFileSync(join(packages, app, file), "utf8"), `packages/${app}/${file}`);
  }
  const lines = apps.map((app) => `  require("./${app}/contract.cjs"),\n`).join("");
  out["index.cjs"] = `"use strict";\n${made("each app's contract.cjs")}module.exports = { apps: [\n${lines}] };\n`;
  return out;
}

/** The copies that are missing, stale or left behind. */
export function staleContracts(root = ROOT) {
  const wanted = appContracts(root);
  const folder = join(root, COPIES);
  const found = existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1).replaceAll("\\", "/"))
    : [];
  return [...new Set([...Object.keys(wanted), ...found])].sort()
    .filter((path) => !Object.hasOwn(wanted, path) || !found.includes(path) || readFileSync(join(folder, path), "utf8") !== wanted[path]);
}

export function writeContracts(root = ROOT) {
  const wanted = appContracts(root);
  rmSync(join(root, COPIES), { recursive: true, force: true });
  for (const [path, text] of Object.entries(wanted)) {
    mkdirSync(dirname(join(root, COPIES, path)), { recursive: true });
    writeFileSync(join(root, COPIES, path), text);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--write")) writeContracts();
  const stale = staleContracts();
  if (stale.length > 0) {
    console.error(`${COPIES} is not what the apps' packages say (${stale.join(", ")}). Run node scripts/app-contracts.mjs --write and commit it.`);
    process.exit(1);
  }
  console.log(`OK — ${COPIES} is what the apps' packages say.`);
}
