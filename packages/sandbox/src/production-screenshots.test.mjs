import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEFAULT_SHOTS, PRODUCTION_ORIGIN, WIDTHS, logPicture, main, parseOverlapFrames, parseSchemes } from "./production-screenshots.mjs";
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
    const { problems } = await main({ SHOTS: "/;/?page=pricing", SCHEMES: "light,dark", OUT_DIR: out, OVERLAP_FRAMES: "0" }, { log: () => {}, launch: async () => fakeBrowser });
    assert.deepEqual(problems, []);
    assert.equal(visited.length, 2 * WIDTHS.length * 2);
    for (const url of visited) assert.ok(url.startsWith(`${PRODUCTION_ORIGIN}/`), url);
    assert.deepEqual([...new Set(contexts.map((c) => c.colorScheme))], ["light", "dark"]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("overlap samples are 20 by default, 0 skips them, and more than 60 is refused", () => {
  assert.equal(parseOverlapFrames(undefined), 20);
  assert.equal(parseOverlapFrames(""), 20);
  assert.equal(parseOverlapFrames("0"), 0);
  assert.throws(() => parseOverlapFrames("61"), /0 to 60/);
  assert.throws(() => parseOverlapFrames("2.5"), /0 to 60/);
});

test("a picture in the log is base64 between begin and end lines, in lines a runner keeps whole", () => {
  const lines = [];
  logPicture((line) => lines.push(line), "01-home-phone-light", Buffer.alloc(9000, 7));
  assert.match(lines[0], /^picture-begin 01-home-phone-light\.jpg 12000$/);
  assert.equal(lines.at(-1), "picture-end 01-home-phone-light.jpg");
  const body = lines.slice(1, -1).map((line) => line.replace(/^picture /, ""));
  assert.ok(body.every((part) => part.length <= 4000));
  assert.deepEqual(Buffer.from(body.join(""), "base64"), Buffer.alloc(9000, 7));
});

test("with pictures on, the first moment a card covers words is printed into the log too", async () => {
  const lines = [];
  const covering = { kind: "flag", rect: { x: 0, y: 0, width: 50, height: 20 } };
  const words = { text: "Pricing", rect: { x: 0, y: 0, width: 200, height: 30 } };
  const frame = { evaluate: async () => ({ covers: [covering], texts: [words], width: 390 }) };
  const fakeBrowser = {
    async newContext() {
      return {
        async newPage() {
          return {
            on() {},
            async goto() {},
            async waitForLoadState() {},
            async waitForTimeout() {},
            async screenshot(options = {}) { return options.type === "jpeg" ? Buffer.from("jpeg") : undefined; },
            async close() {},
            frames: () => [frame],
            mainFrame: () => frame,
          };
        },
        async close() {},
      };
    },
    async close() {},
  };
  const out = mkdtempSync(join(tmpdir(), "prod-shots-"));
  try {
    const { overlaps } = await main(
      { SHOTS: "/?page=pricing", SCHEMES: "light", OUT_DIR: out, OVERLAP_FRAMES: "2", LOG_PICTURES: "1" },
      { log: (line) => lines.push(line), launch: async () => fakeBrowser },
    );
    assert.equal(overlaps.length, WIDTHS.length);
    const moments = lines.filter((line) => /^picture-begin \S+-OVERLAP\.jpg /.test(line));
    assert.equal(moments.length, WIDTHS.length, "one overlap picture per width, the first moment only");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
