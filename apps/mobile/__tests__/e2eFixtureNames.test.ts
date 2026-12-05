/**
 * The e2e fixtures use fake people. This repository is public, and the fixtures
 * under `features/e2e/` are drawn into screenshots and boards that get passed
 * around, so a real teammate's name or handle in one publishes it. They were
 * swept to fake names (Ada, Grace, Lin, Jon and others) on 2026-12-05; this keeps them out.
 *
 * SABOTAGE: put `@seyi` back in any file under `features/e2e/` and this fails,
 * naming the file and line.
 */
import { describe, expect, test } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(__dirname, "..", "features", "e2e");

/** Real people and real workspaces that once sat in these fixtures. Whole words, any case. */
const REAL = /\b(seyi|sayo|shyoh|layomi|keianna|charisma|kansi|john|public-worship)\b/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("e2e fixtures", () => {
  test("name only fake people", () => {
    const found: string[] = [];
    for (const path of files(ROOT)) {
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (REAL.test(line)) found.push(`${relative(ROOT, path)}:${index + 1}`);
        });
    }
    expect(found).toEqual([]);
  });
});
