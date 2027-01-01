/**
 * Takes the four pictures in pictures/ again, from the made-up workspace in apps/mobile/features/e2e/fewAreas.ts:
 *   pnpm --dir apps/mobile build:e2e-web:warm && node overnight/areas-page/shoot.cjs /tmp/areas-pictures
 * It needs Playwright and its Chromium. Delete apps/mobile/web-build afterwards.
 */
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "../../apps/mobile/web-build");
const OUT = process.argv[2] ?? "/tmp/areas-pictures";
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".woff2": "font/woff2", ".png": "image/png" };
const SHOTS = [
  { name: "computer", width: 1440, height: 1100, colorScheme: "light", panel: true },
  { name: "computer-dark", width: 1440, height: 1100, colorScheme: "dark", panel: true },
  { name: "phone", width: 390, height: 1250, colorScheme: "light", panel: false },
  { name: "panel", width: 1440, height: 1500, colorScheme: "light", panel: true },
];

const server = http.createServer((request, response) => {
  let file = path.join(ROOT, path.normalize(decodeURIComponent(request.url.split("?")[0])));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(ROOT, "index.html");
  response.setHeader("content-type", TYPES[path.extname(file)] ?? "application/octet-stream");
  fs.createReadStream(file).pipe(response);
});

server.listen(0, "127.0.0.1", async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const { name, width, height, colorScheme, panel } of SHOTS) {
      const phone = width < 700;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme, isMobile: phone, hasTouch: phone });
      const page = await context.newPage();
      await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
      await page.goto(`http://127.0.0.1:${server.address().port}/e2e-fixture?screen=bot-picker&rebuilt=1&areas=few`);
      await page.getByText("List", { exact: true }).first().click();
      await page.getByTestId("area-row-areas/kitchen").waitFor();
      if (panel) await page.getByTestId("area-row-areas/kitchen").click();
      await page.waitForTimeout(1500);
      await (name === "panel" ? page.getByTestId("area-panel") : page).screenshot({ path: path.join(OUT, `${name}.png`) });
      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
});
