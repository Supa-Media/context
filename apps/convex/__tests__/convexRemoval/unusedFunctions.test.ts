/** Three functions nothing called are gone, and what other functions still need of them is not. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(__dirname, "../..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const scope = JSON.parse(read("scope.json")) as { functions: Record<string, string[]> };

const GONE: [string, string][] = [
  ["functions/workspaces.ts", "getWorkspace"],
  ["functions/shares.ts", "resolveShare"],
  ["functions/blocks.ts", "blockPerson"],
];

describe("functions nobody called", () => {
  test.each(GONE)("%s has no %s, and the list says so", (file, name) => {
    expect(read(file)).not.toMatch(new RegExp(`export const ${name}\\b`));
    expect(scope.functions[file] ?? []).not.toContain(name);
  });

  test("their own handlers went with them", () => {
    expect(existsSync(join(ROOT, "functions/lib/workspaces/read.ts"))).toBe(false);
    expect(read("functions/lib/shares/recipients.ts")).not.toMatch(/resolveShare/);
  });

  test("what the app still uses stays, older installed apps included", () => {
    // Apps from before Dec 30 2026 make a group and add to it themselves (`useGroups.ts`).
    expect(scope.functions["functions/groups.ts"]).toEqual(expect.arrayContaining(["addGroupMember", "createGroup"]));
    expect(scope.functions["functions/blocks.ts"]).toEqual(expect.arrayContaining(["listBlockedPeople", "unblockPerson"]));
    expect(scope.functions["functions/shares.ts"]).toEqual(expect.arrayContaining(["authorizeShareRead", "listSharedWithMe"]));
  });
});
