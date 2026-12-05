#!/usr/bin/env node
/**
 * Screenshots production's public pages signed out, at the widths people use
 * and in both colour schemes, so a UI defect on context.lc can be re-checked
 * and the daily UI diff audit can see what shipped (Steve Jobs for Urkel,
 * 2026-12-04: the design seat's runner cannot open the live site). Run by
 * `.github/workflows/production-screenshots.yml`; the pictures are the run's
 * artifact.
 *
 * Signed out only: no persona, code or token is involved, so nothing secret
 * can reach the public log. A signed-in page is checked on a preview with
 * `preview-screenshots.yml`.
 *
 *   SHOTS="/;/?page=pricing|wait:3000" node packages/sandbox/src/production-screenshots.mjs
 *
 * SHOTS uses the same shot language as screenshots.mjs (a path, then
 * `|`-separated click:, key:, wait: or type: steps). Every shot is taken at
 * every width in every scheme, the viewport first and then the whole page.
 *
 * After the pictures, the page is watched for OVERLAP_FRAMES samples, half a
 * second apart: any demo flag or comment card over words is logged as an
 * `overlap:` line and that moment is kept as `<shot>-OVERLAP.png` (and, with
 * LOG_PICTURES, printed into the log too)
 * (overlap-check.mjs; the bar for defects B2 and B3). LOG_PICTURES=1 also
 * prints each viewport picture into the log as a small JPEG in base64, for a
 * reader who can fetch the log but not the artifact (the design seat's runner);
 * the pages are public and signed out, so the log shows nothing private.
 *
 * Environment: SHOTS (default: the public pages), SCHEMES ("light,dark"),
 * OUT_DIR (default "screenshots"), OVERLAP_FRAMES (default 20, 0 skips the
 * check), LOG_PICTURES ("1" prints them). The origin is always production's.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { overlapsNow } from "./overlap-check.mjs";
import { parseShots } from "./screenshots.mjs";

export const PRODUCTION_ORIGIN = "https://context.lc";

/** The phone, a laptop and a large desktop: the widths every UI defect in Design/UI/defects.csv is checked at. */
export const WIDTHS = [
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: "laptop", width: 1440, height: 900 },
  { name: "desktop", width: 1920, height: 1080 },
];

/** The public pages, signed out: home, pricing and connect, where the demo cursors and the support line live. */
export const DEFAULT_SHOTS = "/|wait:3000;/?page=pricing|wait:3000;/?page=connect|wait:3000;/login|wait:1500";

const SCHEMES = new Set(["light", "dark"]);

/** The most overlap samples a shot may take: 60 is half a minute of the demo. */
export const MAX_OVERLAP_FRAMES = 60;
const OVERLAP_EVERY_MS = 500;
/** One log line of a picture's base64: well under the runner's line limit. */
const PICTURE_LINE = 4000;

/** Parses OVERLAP_FRAMES: a whole number from 0 to MAX_OVERLAP_FRAMES, 20 when unset. */
export function parseOverlapFrames(value) {
  if (value === undefined || value === null || String(value).trim() === "") return 20;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > MAX_OVERLAP_FRAMES) throw new Error(`OVERLAP_FRAMES is 0 to ${MAX_OVERLAP_FRAMES}.`);
  return n;
}

/** Prints a picture into the log between `picture-begin` and `picture-end` lines, for readers who cannot open the artifact. */
export function logPicture(log, file, bytes) {
  const data = Buffer.from(bytes).toString("base64");
  log(`picture-begin ${file}.jpg ${data.length}`);
  for (let at = 0; at < data.length; at += PICTURE_LINE) log(`picture ${data.slice(at, at + PICTURE_LINE)}`);
  log(`picture-end ${file}.jpg`);
}

/** Watches the page for flags and cards over words; returns how many samples had one, and the first one's words. */
async function watchOverlaps(tab, frames, file, out, log, pictures) {
  let hit = 0;
  let first = null;
  for (let i = 0; i < frames; i += 1) {
    const overlaps = await overlapsNow(tab).catch(() => []);
    if (overlaps.length > 0) {
      hit += 1;
      if (first === null) {
        first = overlaps.slice(0, 3);
        await tab.screenshot({ path: join(out, `${file}-OVERLAP.png`) }).catch(() => {});
        // The moment itself, for a reader who cannot open the artifact: the shot above was taken before it.
        if (pictures) {
          const bytes = await tab.screenshot({ type: "jpeg", quality: 45, scale: "css" }).catch(() => null);
          if (bytes) logPicture(log, `${file}-OVERLAP`, bytes);
        }
      }
    }
    if (i < frames - 1) await tab.waitForTimeout(OVERLAP_EVERY_MS);
  }
  return { hit, first };
}

/** Parses SCHEMES, refusing anything but light and dark. */
export function parseSchemes(spec) {
  const items = String(spec ?? "light,dark").split(",").map((item) => item.trim()).filter(Boolean);
  if (items.length === 0) return ["light", "dark"];
  for (const item of items) if (!SCHEMES.has(item)) throw new Error(`"${item}" is not a scheme (light, dark).`);
  return [...new Set(items)];
}

async function runSteps(page, steps) {
  for (const step of steps) {
    if (step.kind === "click") await page.locator(`[data-testid="${step.value}"]`).first().click({ timeout: 15_000 });
    else if (step.kind === "key") await page.keyboard.press(step.value);
    else if (step.kind === "type") await page.keyboard.type(step.value);
    else await page.waitForTimeout(step.ms);
  }
}

export async function main(env = process.env, { log = console.log, launch } = {}) {
  const shots = parseShots(env.SHOTS || DEFAULT_SHOTS);
  const schemes = parseSchemes(env.SCHEMES);
  const overlapFrames = parseOverlapFrames(env.OVERLAP_FRAMES);
  const pictures = env.LOG_PICTURES === "1" || env.LOG_PICTURES === "true";
  const out = env.OUT_DIR || "screenshots";
  mkdirSync(out, { recursive: true });

  const start =
    launch ??
    (() => {
      const require = createRequire(new URL("../../../apps/mobile/package.json", import.meta.url));
      const { chromium } = require("@playwright/test");
      return chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
    });
  const browser = await start();
  const problems = [];
  const overlaps = [];
  try {
    for (const scheme of schemes) {
      for (const { name, width, height, ...rest } of WIDTHS) {
        const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: scheme, ...rest });
        for (const shot of shots) {
          const tab = await context.newPage();
          tab.on("pageerror", (error) => problems.push(`${scheme} ${name} ${shot.path}: ${String(error?.message ?? error).split("\n")[0].slice(0, 160)}`));
          const file = `${shot.name}-${name}-${scheme}`;
          try {
            await tab.goto(`${PRODUCTION_ORIGIN}${shot.path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
            await tab.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
            await runSteps(tab, shot.steps);
            await tab.waitForTimeout(600);
            await tab.screenshot({ path: join(out, `${file}.png`) });
            await tab.screenshot({ path: join(out, `${file}-full.png`), fullPage: true });
            log(`shot ${file}`);
            if (pictures) logPicture(log, file, await tab.screenshot({ type: "jpeg", quality: 45, scale: "css" }));
            if (overlapFrames > 0) {
              const { hit, first } = await watchOverlaps(tab, overlapFrames, file, out, log, pictures);
              const words = first === null ? "" : `: ${first.map((o) => `${o.kind} over "${o.text}" (${o.width}x${o.height}px)`).join("; ")}`;
              log(`overlap ${file}: ${hit} of ${overlapFrames} sample(s)${words}`);
              if (hit > 0) overlaps.push(`${file}: ${hit} of ${overlapFrames}`);
            }
          } catch (error) {
            problems.push(`${scheme} ${name} ${shot.path}: ${String(error?.message ?? error).split("\n")[0].slice(0, 160)}`);
            await tab.screenshot({ path: join(out, `${file}-FAILED.png`) }).catch(() => {});
          } finally {
            await tab.close();
          }
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  // Problems are reported, not fatal: the pictures are the point, and a broken page is what they are for.
  for (const problem of problems) log(`problem: ${problem}`);
  log(`${shots.length * WIDTHS.length * schemes.length} shot(s) in ${out}, ${problems.length} problem(s).`);
  if (overlapFrames > 0) log(overlaps.length === 0 ? "overlaps: none (no flag or comment card over words in any sample)" : `overlaps: ${overlaps.join(", ")}`);
  return { problems, overlaps };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.env);
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
