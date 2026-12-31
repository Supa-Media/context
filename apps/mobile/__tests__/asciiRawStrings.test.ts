import { expect, test } from "@jest/globals";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { splitWebsiteCast } from "@context/shared";
const { APP_SCREENS } = require("../../../scripts/app-screens.cjs") as { APP_SCREENS: readonly string[] };

/*
  The build writes every other character past ASCII as an escape, but it cannot
  change a `String.raw` template. One curly apostrophe left in one makes a
  browser hold the whole main script, 4.5 MB, at two bytes a letter instead of
  one (docs/decisions/app-and-console/offline-lists-held.md). Write `\u2019` there instead:
  a regular expression reads the escape itself.
*/
const ROOT = join(__dirname, "..", "..", "..");
const RAW = /String\.raw`[^`]*\P{ASCII}[^`]*`/u;

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return /^(node_modules|__tests__|dist)$/.test(entry.name) ? [] : sources(path);
    return /(?<!\.generated)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test("no String.raw template holds a character past ASCII", () => {
  const files = ["packages/shared/src", "packages/meetings/saving", "apps/mobile/app", "apps/mobile/features", ...APP_SCREENS].flatMap((folder) => sources(join(ROOT, folder)));
  expect(files.length).toBeGreaterThan(500);
  expect(files.filter((file) => RAW.test(readFileSync(file, "utf8"))).map((file) => relative(ROOT, file))).toEqual([]);
});

test("somebody's agent is read with either apostrophe", () => {
  for (const mark of ["'", "\u2019"]) {
    const { steps, problems } = splitWebsiteCast(`# A\n\n\`\`\`cast\n@jon${mark}s Claude joins\n\`\`\`\n`);
    expect(problems).toEqual([]);
    expect(JSON.stringify(steps)).toContain("@jon's Claude");
  }
});
