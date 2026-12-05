/**
 * The e2e fixtures and the demo console use fake people. This repository is
 * public, and both are drawn into screenshots, boards and the landing page's
 * demo, so a real teammate's name, handle or workspace in one publishes it.
 * `features/e2e/` was swept to fake names (Ada, Grace, Lin, Jon and others) on
 * 2026-12-05 (context#307), and the demo data the landing page and the e2e
 * console read (`features/console/placeholderData/`, `useDemoConsoleData.ts`,
 * `e2eFixtureData.ts`) the same day, to the same names; this keeps them out.
 *
 * SABOTAGE: put `@seyi` back in any file below and this fails, naming the file
 * and line.
 */
import { describe, expect, test } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const APP = join(__dirname, "..");
const CONSOLE = join(APP, "features", "console");

/** Where fake people are the rule: whole folders, and single files. */
const ROOTS = [
  join(APP, "features", "e2e"),
  join(CONSOLE, "placeholderData"),
  join(CONSOLE, "useDemoConsoleData.ts"),
  join(CONSOLE, "e2eFixtureData.ts"),
];

/** Real people and real workspaces that once sat in these files. Whole words, any case. */
const REAL =
  /\b(seyi|sayo|shyoh|layomi|keianna|charisma|kansi|john|lk|public-worship|public worship|global echo|ltn)\b/i;

function files(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => {
    const child = join(path, name);
    return statSync(child).isDirectory() ? files(child) : /\.(ts|tsx)$/.test(name) ? [child] : [];
  });
}

describe("e2e fixtures and demo data", () => {
  test.each(ROOTS.map((root) => [relative(APP, root), root]))("%s names only fake people", (_name, root) => {
    const found: string[] = [];
    for (const path of files(root)) {
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (REAL.test(line)) found.push(`${relative(APP, path)}:${index + 1}`);
        });
    }
    expect(found).toEqual([]);
  });
});
