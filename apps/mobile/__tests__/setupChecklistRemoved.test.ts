/**
 * SUPA-282: the console no longer draws the "set up" checklist or the
 * "You're set up." card.
 *
 * Source-level guard, run in plain node. It fails on the revision before
 * #1134 (the `features/console/setupWidget` folder exists and the console
 * route mounts `SetupWidgetHost`) and passes on #1134 and on main.
 */

import { describe, expect, test } from "@jest/globals";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");

describe("setup checklist removal", () => {
  test("the setupWidget feature folder is gone", () => {
    expect(existsSync(join(root, "features/console/setupWidget"))).toBe(false);
  });

  test("the console route does not mount the checklist host", () => {
    const route = readFileSync(join(root, "app/(app)/(workspace)/console/[slug]/index.tsx"), "utf8");
    expect(route).not.toMatch(/SetupWidget|setupWidget/);
  });
});
