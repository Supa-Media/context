/**
 * The console no longer carries a setup checklist (SUPA-282, PR #1134).
 *
 * #1134 deleted setupWidget.test.ts with the widget and left nothing that fails if the widget comes back. This one
 * does: it fails on the main before #1134 (the widget directory and its host in the console route exist there) and
 * passes after it.
 */
import { describe, expect, test } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";

const mobile = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(mobile, rel), "utf8");

describe("the console setup checklist stays removed", () => {
  test("its feature folder is gone", () => {
    expect(fs.existsSync(path.join(mobile, "features/console/setupWidget"))).toBe(false);
  });

  test("the console route does not mount it", () => {
    const route = read("app/(app)/console/[slug]/index.tsx");
    expect(route).not.toMatch(/SetupWidget|setupWidget|SetupDone/);
  });

  test("no source file imports it", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name) && !full.endsWith("setupChecklistRemoved.test.ts") && /setupWidget\/|SetupWidgetHost/.test(fs.readFileSync(full, "utf8"))) hits.push(path.relative(mobile, full));
      }
    };
    for (const d of ["app", "features", "components"]) if (fs.existsSync(path.join(mobile, d))) walk(path.join(mobile, d));
    expect(hits).toEqual([]);
  });
});
