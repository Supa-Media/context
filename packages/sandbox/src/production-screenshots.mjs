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
 * Environment: SHOTS (default: the public pages), SCHEMES ("light,dark"),
 * OUT_DIR (default "screenshots"). The origin is always production's.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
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
  return { problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.env);
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
