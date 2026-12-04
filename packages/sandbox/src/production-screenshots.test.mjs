import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEFAULT_SHOTS, PRODUCTION_ORIGIN, WIDTHS, main, parseSchemes } from "./production-screenshots.mjs";
import { parseShots } from "./screenshots.mjs";

test("the widths are the defect sheet's: 390, 1440 and 1920", () => {
  assert.deepEqual(WIDTHS.map((w) => w.width), [390, 1440, 1920]);
});

test("schemes are light and dark by default, and nothing else is accepted", () => {
  assert.deepEqual(parseSchemes(undefined), ["light", "dark"]);
  assert.deepEqual(parseSchemes("dark"), ["dark"]);
  assert.throws(() => parseSchemes("light,sepia"), /not a scheme/);
});

test("the default shots are paths, never another origin", () => {
  for (const shot of parseShots(DEFAULT_SHOTS)) assert.ok(shot.path.startsWith("/") && !shot.path.startsWith("//"));
  assert.throws(() => parseShots("https://example.com/"), /not a path/);
});

test("every shot goes to production's origin, in each width and scheme, signed out", async () => {
  const visited = [];
  const contexts = [];
  const fakeBrowser = {
    async newContext(options) {
      contexts.push(options);
      return {
        async newPage() {
          return {
            on() {},
            async goto(url) { visited.push(url); },
            async waitForLoadState() {},
            async waitForTimeout() {},
            async screenshot() {},
            async close() {},
            locator() { return { first: () => ({ click: async () => {} }) }; },
            keyboard: { press: async () => {}, type: async () => {} },
          };
        },
        async addInitScript() { throw new Error("a production shot never puts anything into the page's storage"); },
        async close() {},
      };
    },
    async close() {},
  };
  const out = mkdtempSync(join(tmpdir(), "prod-shots-"));
  try {
    const { problems } = await main({ SHOTS: "/;/?page=pricing", SCHEMES: "light,dark", OUT_DIR: out }, { log: () => {}, launch: async () => fakeBrowser });
    assert.deepEqual(problems, []);
    assert.equal(visited.length, 2 * WIDTHS.length * 2);
    for (const url of visited) assert.ok(url.startsWith(`${PRODUCTION_ORIGIN}/`), url);
    assert.deepEqual([...new Set(contexts.map((c) => c.colorScheme))], ["light", "dark"]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
