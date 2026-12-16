// Install at run time so existing snapshots can use the browser already in the image.
export const BOX_UI = String.raw`#!/usr/bin/env node
// Use the image's matched pair even in a checkout with another Playwright version.
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { parseArgs } = require("node:util");
const { strict: assert } = require("node:assert");

const usage = [
  "box-ui check",
  "box-ui URL output.png [--mobile] [--dark] [--steps file.mjs]",
  "  Desktop 1440x900 or mobile touch emulation 390x844. Light by default.",
  "  For interactions and readiness checks, export default async function(page) { ... }",
  "  from a trusted local file. It receives a Playwright Page before capture.",
  "  Exit 1 on HTTP errors, failed steps, page exceptions or console errors.",
  "  Inspect the screenshot to verify the intended state. Run only on authorized pages.",
].join("\n");

async function check() {
  const { positionals, values } = parseArgs({
    options: { mobile: { type: "boolean" }, dark: { type: "boolean" },
      steps: { type: "string" }, help: { type: "boolean" } },
    allowPositionals: true,
  });
  if (values.help) return console.log(usage);
  const [url, output] = positionals;
  const probe = url === "check" && positionals.length === 1;
  if (!probe && (positionals.length !== 2 || !/^https?:\/\//i.test(url) || !/\.png$/i.test(output))) {
    throw Error(usage);
  }

  process.env.PLAYWRIGHT_BROWSERS_PATH = "/opt/pw-browsers";
  const { chromium } = require("/usr/local/lib/node_modules/playwright");
  const browser = await chromium.launch({ timeout: 10000 });
  try {
    const page = await browser.newPage({
      viewport: values.mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: !!values.mobile, hasTouch: !!values.mobile,
      colorScheme: values.dark ? "dark" : "light",
    });
    page.setDefaultTimeout(15000);
    if (probe) {
      await page.setContent('<button onclick="this.textContent=123">Test</button>');
      await page.getByRole("button").click();
      assert.equal(await page.locator("button").textContent(), "123");
      assert.ok((await page.screenshot()).length);
      return console.log("Chromium rendered, clicked and captured a screenshot.");
    }

    // Keep page text, query strings and credentials out of the run transcript.
    let errors = 0;
    page.on("pageerror", () => { errors++; });
    page.on("console", message => { if (message.type() === "error") errors++; });
    const response = await page.goto(url);
    if (!response?.ok()) {
      console.error("Navigation failed, HTTP " + (response?.status() ?? "unknown"));
      process.exitCode = 1;
      return;
    }
    if (values.steps) {
      const steps = await import(pathToFileURL(resolve(values.steps)).href);
      await steps.default(page);
    }
    await page.screenshot({ path: output, animations: "disabled" });
    console.log(JSON.stringify({ output, viewport: page.viewportSize(), theme: values.dark ? "dark" : "light", errors }));
    if (errors) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

check().catch(error => {
  console.error(error.message === usage ? usage : "Browser check failed (" + (error instanceof Error ? error.constructor.name : "unknown") + "). Check the URL, steps and browser with box-ui check.");
  process.exitCode = 1;
});
`;
