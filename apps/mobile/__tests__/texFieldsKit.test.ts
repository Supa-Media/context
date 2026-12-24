/**
 * Every field on Tex's pages is the kit's `TextField` (SUPA-337): one box, one height beside a button, the
 * accent edge while typing, and an error the field itself says. These pages once kept a second field recipe.
 */
import { describe, expect, test } from "@jest/globals";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "../features/tex");
const files = ["page", "history"].flatMap((folder) =>
  readdirSync(join(root, folder))
    .filter((name) => /\.tsx$/.test(name))
    .map((name) => join(folder, name)),
);

describe("fields on Tex's pages", () => {
  test("none draws a raw TextInput", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((file) => /<TextInput\b/.test(readFileSync(join(root, file), "utf8")))).toEqual([]);
  });

  test("the pages keep no field recipe of their own", () => {
    expect(readFileSync(join(root, "page/TexPageParts.tsx"), "utf8")).not.toMatch(/\binput:\s*\{/);
  });
});
