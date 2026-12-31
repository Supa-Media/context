const fs = require("node:fs");
const path = require("node:path");
const { describe, expect, test } = require("@jest/globals");

/**
 * A phone has a `window` and no `window.location`. Every fixture is loaded when
 * `/e2e-fixture` is, so one bare `window.location.search` in any of them closes
 * a simulator build on demo data as it starts (SUPA-344).
 *
 * SABOTAGE: take the `?` out of the read in `BotsPageFixture.tsx`.
 */
const dir = path.join(__dirname, "..", "features", "e2e");
const files = fs.readdirSync(dir, { recursive: true }).filter((file) => /(?<!\.web)\.tsx?$/.test(file));

describe("the fixtures on a phone", () => {
  test("none reads through window.location as if it were there", () => {
    expect(files).toContain("BotsPageFixture.tsx");
    const bare = files.filter((file) => /\bwindow\.location\.\w/.test(fs.readFileSync(path.join(dir, file), "utf8")));
    expect(bare).toEqual([]);
  });
});
