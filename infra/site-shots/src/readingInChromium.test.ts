import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Reading } from "./browse";
import { SNAPSHOT_SOURCE } from "./reading";

/*
  The snapshot source in a real browser, where size, visibility and `closest`
  are the engine's and not linkedom's. Off unless asked for, since it needs a
  Chromium: the Test Workers job installs one and sets READING_IN_CHROMIUM.
  Once asked for it never skips; with no browser it fails.
  By hand: READING_IN_CHROMIUM=1 pnpm exec vitest run src/readingInChromium.test.ts
  (CHROMIUM_PATH names a browser Playwright did not install).
*/
describe.skipIf(!process.env.READING_IN_CHROMIUM)("a page's sections in Chromium", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  }, 60_000);
  afterAll(() => browser?.close());

  async function read(html: string): Promise<[string, string | undefined][]> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    await page.setContent(html);
    const { elements } = (await page.evaluate(SNAPSHOT_SOURCE)) as Reading;
    await page.close();
    return elements.map((element) => [element.label, element.section]);
  }

  it("starts a section at a heading inside a focusable main or tab panel, and not at a card's own heading", async () => {
    const elements = await read(`<main tabindex="0">
      <h2>Overview</h2><a href="https://a.example/1">One</a>
      <div role="tabpanel" tabindex="0"><h2>Pricing</h2><a href="https://a.example/2">Plans</a></div>
      <div onclick="void 0"><h3>Card</h3><p>Words</p></div>
      <a href="https://a.example/3">Last</a>
    </main>`);
    const sections = elements.filter(([, section]) => section);
    expect(sections).toEqual([["One", "Overview"], ["Plans", "Pricing"]]);
    expect(elements.find(([label]) => label === "Last")).toEqual(["Last", undefined]);
  });

  it.each([
    ["a hidden button", (name: string) => `<h3>${name}</h3><button style="display:none">Quick add</button>`],
    ["a disabled button", (name: string) => `<h3>${name}</h3><button disabled>Add</button>`],
    ["an image link above its title", (name: string) => `<a href="https://a.example/${name}" aria-label="Photo"><img alt="" width="40" height="40"></a><h3>${name}</h3>`],
  ])("keeps a clickable card's title to the card when it holds only %s", async (_, card) => {
    const elements = await read(`<div onclick="void 0">${card("Alpha")}</div><div onclick="void 0">${card("Beta")}</div><button>Checkout</button>`);
    expect(elements.at(-1)?.[0]).toBe("Checkout");
    expect(elements.filter(([, section]) => section)).toEqual([]);
  });

  it("says where See also starts", async () => {
    const before = Array.from({ length: 305 }, (_, i) => `<li><a href="https://a.example/p${i}">Page ${i}</a></li>`).join("");
    const elements = await read(`<ul>${before}</ul><h2>See also</h2><ul><li><a href="https://a.example/d">Discman</a></li>
      <li><a href="https://a.example/l">List of products</a></li></ul>`);
    expect(elements.filter(([, section]) => section)).toEqual([["Discman", "See also"]]);
  });
});
