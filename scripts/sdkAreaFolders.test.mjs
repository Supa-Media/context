// Areas, Organization and Bots draw on one page today, and Areas is becoming an
// app Context can ship without (SUPA-553). Every import that crosses between
// the three is listed in area-folder-crossings.json, and that list only
// shrinks. Bots stay in Context, so only what Areas and Organization take from
// Bots may be left at the end. Run by SDK_CHECK on every pull request
// (docs/decisions/app-and-console/areas-apart.md).
//
// Sabotage, confirmed: `../areas/readings` imported in appDoors/bots/page.ts, by
// `import`, `import type`, `require` and `import()`, and a line left in the
// list after its import was gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIST = "scripts/area-folder-crossings.json";
const FEATURES = "apps/mobile/features/";
// The screens of Organization, Mail and Bots are packages of their own: what they take from the console is in their `appHosts` folder.
const OWNERS = {
  areas: ["console/files/folderPage/areas/"],
  organization: ["console/appHosts/organization/", "console/appDoors/organization/"],
  bots: ["console/botServer/", "console/appHosts/bots/", "console/appDoors/bots/", "console/appHosts/mail/", "console/appDoors/mail/"],
};

const ownerOf = file => Object.keys(OWNERS).find(owner => OWNERS[owner].some(folder => file.startsWith(folder)));

/** Each import in `files` (path under features/ to its text) that goes from one owner's folder to another's. */
export function crossings(files) {
  const stems = new Map([...files.keys()].map(file => [file.replace(/(\/index)?\.tsx?$/, ""), file]));
  const found = {};
  for (const [file, source] of files) {
    const from = ownerOf(file);
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      const path = fileName.startsWith("@/features/") ? fileName.slice(11) : fileName.startsWith(".") ? posix.join(posix.dirname(file), fileName) : null;
      const to = path === null ? undefined : ownerOf(path);
      if (to === undefined || to === from) continue;
      (found[`${from} to ${to}`] ??= new Set()).add(`${file} takes ${stems.get(path) ?? path}`);
    }
  }
  return Object.fromEntries(Object.keys(found).sort().map(key => [key, [...found[key]].sort()]));
}

const files = new Map(execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate",
  ...Object.values(OWNERS).flat().map(folder => FEATURES + folder)], { cwd: ROOT, encoding: "utf8" })
  .split("\0").filter(file => /\.tsx?$/.test(file) && existsSync(join(ROOT, file)))
  .map(file => [file.slice(FEATURES.length), readFileSync(join(ROOT, file), "utf8")]));

test("the imports that cross between Areas, Organization and Bots only get fewer", () => {
  for (const folder of Object.values(OWNERS).flat()) assert.ok([...files.keys()].some(file => file.startsWith(folder)), `${folder} was read`);
  const listed = JSON.parse(readFileSync(join(ROOT, LIST), "utf8"));
  const now = crossings(files);
  for (const key of new Set([...Object.keys(listed), ...Object.keys(now)])) {
    const was = listed[key] ?? [], is = now[key] ?? [];
    assert.deepEqual(is.filter(line => !was.includes(line)), [], `new imports from ${key}: have the page that draws both hand it over instead`);
    assert.deepEqual(was.filter(line => !is.includes(line)), [], `gone from ${key}: take these out of ${LIST}`);
  }
});

test("a crossing is found however it is written", () => {
  const from = "console/appDoors/bots/x.ts";
  const to = "console/files/folderPage/areas/seat.ts";
  for (const line of ['import { a } from "../../files/folderPage/areas/seat";', 'import type { A } from "../../files/folderPage/areas/seat";', 'export { a } from "../../files/folderPage/areas/seat";',
    'const a = require("../../files/folderPage/areas/seat");', 'const a = () => import("../../files/folderPage/areas/seat");', 'type A = import("../../files/folderPage/areas/seat").A;', 'import { a } from "@/features/console/files/folderPage/areas/seat";']) {
    assert.deepEqual(crossings(new Map([[from, line], [to, ""]])), { "bots to areas": [`${from} takes ${to}`] }, line);
  }
  assert.deepEqual(crossings(new Map([[from, 'import { a } from "./seat"; import { b } from "../model";']])), {});
});
