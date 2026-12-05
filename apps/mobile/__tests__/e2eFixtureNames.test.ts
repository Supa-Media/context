/**
 * The e2e fixtures and the demo console use fake people. This repository is
 * public, and both are drawn into screenshots, boards and the landing page's
 * demo, so a real teammate's name, handle or workspace in one publishes it.
 * `features/e2e/` was swept to fake names (Ada, Grace, Lin, Jon and others) on
 * 2026-12-05 (context#307), and the demo data the landing page and the e2e
 * console read (`features/console/placeholderData/`, `useDemoConsoleData.ts`,
 * `e2eFixtureData.ts`) the same day, to the same names (context#310). The
 * tests and fixtures everywhere else in the repository followed (Nora, Tess,
 * Wren, Juno and Harbor Choir, names nothing else here uses, so no test's two
 * people became one). This keeps them all out.
 *
 * One thing may still name a real person: a credit for a dated decision, such
 * as `(Seyi, 2026-12-03)` or `Sayo through Billy, 2026-12-04`. That names them
 * on purpose, as the docs do. A handle (`@seyi`, `user_seyi`) never passes.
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

/** Everything under these that is a test or a fixture. */
const REPO = join(APP, "..", "..");
const TEST_ROOTS = ["apps", "infra", "packages", "scripts"].map((name) => join(REPO, name));
const SKIP_DIR = /^(node_modules|dist|build|\.expo|\.wrangler|coverage|ios|android)$/;
const TEST_FILE = /(\/__tests__\/|\/test\/|\/e2e\/|\.test\.|\.spec\.|fixture)/i;

/**
 * The real people and workspace the tests once named, inside any word too (`user_seyi`, `SAYO_TOKEN`), any case.
 * `john` and `lk` are too common here. `lilseyi` is the repository's own account in the app's config, not a fixture.
 */
const REAL_IN_TESTS = /(seyi|sayo|shyoh|layomi|keianna|charisma|kansi)|public.worship/i;
const ACCOUNT = /lilseyi/g;
/** A credit for a dated decision: the person's name, then (perhaps through someone) the date. */
const CREDIT =
  /\b(Seyi|Sayo|Shyoh|Layomi)(, (?:through|via) \w+, |, | (?:through|via|and) \w+, |'s chat, | took that limit on )?20\d\d-\d\d-\d\d/g;

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIP_DIR.test(name) ? [] : testFiles(path);
    return /\.(ts|tsx|js|mjs|cjs|json)$/.test(name) && TEST_FILE.test(path) ? [path] : [];
  });
}

describe("tests and fixtures across the repository", () => {
  test("name only fake people, but in dated credits", () => {
    const found: string[] = [];
    for (const path of TEST_ROOTS.flatMap(testFiles)) {
      if (path === __filename) continue;
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (REAL_IN_TESTS.test(line.replace(ACCOUNT, "").replace(CREDIT, ""))) found.push(`${relative(REPO, path)}:${index + 1}`);
        });
    }
    expect(found).toEqual([]);
  });
});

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
