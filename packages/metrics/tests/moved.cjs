/** What the move's tests share: where a file went, and whether the old path only hands it on. */
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { dirname, join, relative, resolve } = require("node:path");

const ROOT = resolve(__dirname, "../../..");
const DATA = "apps/mobile/features/console/files/data";
const AREAS = "apps/mobile/features/console/files/folderPage/areas";

/** The moved file's full path, or a plain failure while it isn't there. */
function there(path) {
  const full = join(ROOT, path);
  if (!existsSync(full)) throw new Error(`${path} isn't there yet`);
  return full;
}

/** The old path still answers, and holds nothing but one `export * from` of the moved file. */
function handsOn(before, now) {
  const text = readFileSync(there(before), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").trim();
  const said = /^export \* from "([^"]+)";?$/.exec(text);
  if (said === null) throw new Error(`${before} should be one line: export * from "…/${now}"`);
  const bare = (path) => path.replace(/\.[jt]s$/, "");
  const to = said[1].startsWith("@context/metrics/") ? said[1].replace("@context/metrics", "packages/metrics") : relative(ROOT, resolve(ROOT, dirname(before), said[1]));
  assert.equal(bare(to), bare(now), `${before} hands on something else`);
}

const was = (name) => JSON.parse(readFileSync(join(__dirname, "was", `${name}.json`), "utf8"));

module.exports = { AREAS, DATA, ROOT, handsOn, there, was };
