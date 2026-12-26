import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "@jest/globals";

describe("the signed-in console route", () => {
  test("does not mount the first-run setup checklist", () => {
    const route = readFileSync(join(__dirname, "../app/(app)/console/[slug]/index.tsx"), "utf8");

    expect(route).not.toMatch(/SetupWidgetHost/);
  });
});
