import { expect, test, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { build } from "esbuild";

/**
 * A still preview contacts nobody: connections are counted at a real server,
 * not only requests, since a browser can open one it never sends anything on.
 *
 * Run in the full Chromium (`browser.yml`): it acts on markup that WebKit, and
 * the headless shell Playwright uses by default, leave alone.
 * The control draws the same markup as written and has to be heard from, so the
 * case after it cannot pass because the server was unreachable.
 */

test.use({ channel: "chromium" });
test.skip(({ browserName }) => browserName !== "chromium", "only Chromium's own loading is measured here");

const REPO = join(__dirname, "../../../..");

/** Every way in one page; each names its own path. */
const everyWay = (away: string) => `<p id="shown">Drawn</p>
<link rel="preconnect" href="${away}"><link rel="dns-prefetch" href="${away}"><link rel="prefetch" href="${away}/prefetch"><link rel="prerender" href="${away}/prerender"><link rel="stylesheet" href="${away}/sheet">
<noscript><link rel="prerender" href="${away}/noscript"></noscript>
<iframe src="${away}/frame"></iframe><iframe srcdoc="<iframe src='${away}/nested'></iframe><link rel='prerender' href='${away}/nested-link'>"></iframe>
<div><template shadowrootmode="open"><iframe src="${away}/shadow"></iframe><link rel="prerender" href="${away}/shadow-link"></template></div>
<object data="${away}/object"></object><embed src="${away}/embed"><img src="${away}/image"><video src="${away}/video" autoplay></video>
<style>@import url(${away}/import);@font-face{font-family:f;src:url(${away}/font)}p{background:url(${away}/background);font-family:f}</style>
<svg><image href="${away}/svg"></image><foreignObject width="9" height="9"><iframe src="${away}/foreign"></iframe></foreignObject></svg>
<meta http-equiv="refresh" content="0;url=${away}/refresh">`;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function contacts(page: Page, how: "as written" | "fence" | "embed" | "mock before Run"): Promise<{ connections: number; asked: string[] }> {
  const heard = { connections: 0, asked: [] as string[] };
  const other = createServer((request, response) => {
    heard.asked.push(request.url ?? "");
    response.end("other");
  }).on("connection", () => (heard.connections += 1));
  const app = createServer((_request, response) => response.setHeader("content-type", "text/html").end('<!doctype html><meta charset="utf-8"><title>app</title><body></body>'));
  const [away, home] = await Promise.all([listen(other), listen(app)]);
  const html = JSON.stringify(everyWay(away));
  const bundle = await build({
    stdin: {
      contents: `import { HtmlPreviewWidget, previewDocument } from "./apps/mobile/features/console/files/livePreview/htmlPreview";
        import { MockFrameWidget, StillMockWidget } from "./apps/mobile/features/console/files/mockFrame/widget";
        const html = ${html}, how = ${JSON.stringify(how)};
        const host = { origin: "https://context-embed.example.workers.dev", notePath: () => "a.md", read: async () => html };
        const dom = how === "embed" ? new StillMockWidget("a.html", host).toDOM() : how === "mock before Run" ? new MockFrameWidget("mock", { kind: "inline", html }, host).toDOM() : new HtmlPreviewWidget(html).toDOM();
        if (how === "as written") dom.querySelector("iframe").setAttribute("srcdoc", previewDocument("") + html);
        document.body.append(dom);`,
      resolveDir: REPO,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN": '""', "process.env.NODE_ENV": '"production"' },
  });
  await page.goto(home);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.frameLocator("iframe").first().locator("#shown")).toHaveText("Drawn");
  await page.waitForTimeout(3000);
  for (const server of [other, app]) {
    server.close();
    server.closeAllConnections();
  }
  return heard;
}

test("control: drawn as written, the page is heard from", async ({ page }) => {
  expect((await contacts(page, "as written")).connections).toBeGreaterThan(0);
});

for (const how of ["fence", "embed", "mock before Run"] as const) {
  test(`a still ${how} opens no connection and sends no request`, async ({ page }) => {
    expect(await contacts(page, how)).toEqual({ connections: 0, asked: [] });
  });
}

test("an element named like a property the filter reads hides nothing from it", async ({ page }) => {
  const names = ["attributes", "localName", "namespaceURI", "childNodes", "replaceWith", "remove", "removeAttribute", "getAttribute", "querySelectorAll", "documentElement", "outerHTML"];
  const bundle = await build({
    stdin: { contents: 'export { stillMarkup } from "./apps/mobile/features/console/files/livePreview/stillMarkup";', resolveDir: REPO, loader: "ts" },
    bundle: true,
    write: false,
    format: "iife",
    globalName: "still",
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  for (const name of names) {
    for (const fields of [1, 2]) {
      const field = `<input name="${name}">`;
      const html = `<p>before</p><form action="https://other.test/x">${field.repeat(fields)}</form><img name="${name}" src="https://other.test/x"><p>after</p>`;
      const drawn = await page.evaluate((markup) => (window as unknown as { still: { stillMarkup(html: string): string } }).still.stillMarkup(markup), html);
      expect(drawn, name).toContain(`<p>before</p><form>${field.repeat(fields)}</form><img name="${name}"><p>after</p>`);
    }
  }
});
