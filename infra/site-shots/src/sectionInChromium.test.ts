import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sectionSource } from "./shoot";

/* Off unless asked for, like `readingInChromium.test.ts`, which says how to run it. */
describe.skipIf(!process.env.READING_IN_CHROMIUM)("a section's picture in Chromium", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  }, 60_000);
  afterAll(() => browser?.close());

  const TALL = `<div style="height:6000px">Welcome</div><h2>Photo <em>wall</em></h2><img alt="Two people singing" width="300" height="300"><div style="height:4000px"></div>`;

  it.each([
    ["the document scrolls", `<body style="margin:0"><div class="ctx-site">${TALL}</div></body>`],
    ["the site scrolls in a box of its own", `<body style="margin:0"><div class="ctx-site"><div style="height:100vh;overflow-y:auto">${TALL}</div></div></body>`],
  ])("scrolls to a heading or a picture's words when %s", async (_, html) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 2000 } });
    await page.setContent(html);
    const topOf = (selector: string) => page.evaluate<number>(`document.querySelector("${selector}").getBoundingClientRect().top`);
    const below = (await page.evaluate(sectionSource("photo  WALL"))) as number;
    expect(Math.abs((await topOf("h2")) - 80)).toBeLessThan(2);
    expect(below).toBeGreaterThan(2000);
    await page.evaluate(sectionSource("people singing"));
    expect(Math.abs((await topOf("img")) - 80)).toBeLessThan(2);
    expect(await page.evaluate(sectionSource("nowhere"))).toBe(-1);
    await page.close();
  }, 20_000);
});
