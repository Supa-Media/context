import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { build } from "esbuild";

/**
 * A still mock is a picture: the keyboard goes past it, from either side. A
 * link in one resolves against the app's own address, so Enter on it would load
 * the app where the picture was.
 *
 * Run in WebKit and in Chromium (`browser.yml`), whose Tab orders are their
 * own. The control takes the frame's `tabindex` off and has to be reached and
 * replaced, so the cases after it cannot pass because no key was heard.
 */

const APP = "https://context.lc";
const REPO = join(__dirname, "../../../..");
const PAGE = '<p id="shown">Drawn</p><a href="https://other.test/x">Away</a> <a href="#part">Part</a><p id="part">Part</p>';

type How = "fence" | "embed" | "mock before Run";

/** The real widget between two buttons, and nothing else on the page. */
async function draw(page: Page, how: How): Promise<void> {
  const bundle = await build({
    stdin: {
      contents: `import { HtmlPreviewWidget } from "./apps/mobile/features/console/files/livePreview/htmlPreview";
        import { MockFrameWidget, StillMockWidget } from "./apps/mobile/features/console/files/mockFrame/widget";
        const html = ${JSON.stringify(PAGE)}, how = ${JSON.stringify(how)};
        const host = { origin: "https://context-embed.example.workers.dev", notePath: () => "a.md", read: async () => html };
        const button = (id) => Object.assign(document.createElement("button"), { id, textContent: id });
        const dom = how === "embed" ? new StillMockWidget("a.html", host).toDOM() : how === "fence" ? new HtmlPreviewWidget(html).toDOM() : new MockFrameWidget("mock", { kind: "inline", html }, host).toDOM();
        document.body.append(button("before"), dom, button("after"));`,
      resolveDir: REPO,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN": '""', "process.env.NODE_ENV": '"production"' },
  });
  await page.context().route("**/*", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><title>app</title><body>The app</body>' }));
  await page.goto(`${APP}/note`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.frameLocator("iframe").locator("#shown")).toHaveText("Drawn");
}

/** Tab from one button towards the other, saying whether a frame was ever stopped at, and press Enter there. */
async function entersFrame(page: Page, from: "before" | "after"): Promise<boolean> {
  await page.locator(`#${from}`).focus();
  for (let stops = 0; stops < 20; stops += 1) {
    await page.keyboard.press(from === "before" ? "Tab" : "Shift+Tab");
    const at = await page.evaluate(() => (document.activeElement?.tagName === "IFRAME" ? "frame" : document.activeElement?.id));
    if (at === "frame") {
      await page.keyboard.press("Enter");
      return true;
    }
    if (at === (from === "before" ? "after" : "before")) return false;
  }
  throw new Error("Tab never got across");
}

test("control: without its tabindex the frame is reached, and Enter replaces the picture", async ({ page }) => {
  await draw(page, "fence");
  await page.locator("iframe").evaluate((frame) => frame.removeAttribute("tabindex"));
  expect(await entersFrame(page, "before")).toBe(true);
  await expect(page.frameLocator("iframe").locator("body")).toHaveText("The app");
});

for (const how of ["fence", "embed", "mock before Run"] as const) {
  test(`the keyboard goes past a still ${how}`, async ({ page }) => {
    await draw(page, how);
    for (const from of ["before", "after"] as const) expect(await entersFrame(page, from), from).toBe(false);
    await expect(page.frameLocator("iframe").locator("#shown")).toHaveText("Drawn");
  });
}
