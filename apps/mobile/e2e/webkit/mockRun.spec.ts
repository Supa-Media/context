import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

/**
 * A mock runs only once Run is pressed: the real widget
 * (`mockFrame/widget.ts`) with the real Worker (`infra/embed-sandbox`) in a real
 * engine. jsdom enforces no sandbox, so `mockRun.test.ts` can only say which
 * frame is made; whether the page's script ran is this file's to show.
 */

const APP = "https://context.lc";
const EMBED = "https://context-embed.example.workers.dev";
const REPO = join(__dirname, "../../../..");
const MOCK = '<p id="shown">Drawn</p><input id="typed"><script>document.getElementById("shown").textContent = "Ran";</script>';

async function openNote(page: Page): Promise<string[]> {
  const worker = ((await import(pathToFileURL(join(REPO, "infra/embed-sandbox/src/worker.js")).href)) as { default: { fetch(request: Request, env: unknown): Promise<Response> } }).default;
  const bundle = await build({
    stdin: {
      contents: `import { MockFrameWidget } from "./apps/mobile/features/console/files/mockFrame/widget";
        const host = { origin: ${JSON.stringify(EMBED)}, notePath: () => "a.md", read: async () => ${JSON.stringify(MOCK)} };
        for (const source of [{ kind: "inline", html: ${JSON.stringify(MOCK)} }, { kind: "file", path: "a.html" }]) document.body.append(new MockFrameWidget("mock", source, host, 200).toDOM());`,
      resolveDir: REPO,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN": '""', "process.env.NODE_ENV": '"production"' },
  });
  const asked: string[] = [];
  await page.context().route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === APP) return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><title>app</title><body></body>' });
    asked.push(url.origin + url.pathname);
    if (url.origin !== EMBED) return route.abort();
    const answer = await worker.fetch(new Request(url), { FRAME_ANCESTORS: APP });
    return route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) });
  });
  await page.goto(`${APP}/note`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  return asked;
}

test("a fence and a file are drawn without running, and each runs once its own Run is pressed", async ({ page }) => {
  const asked = await openNote(page);
  const blocks = page.locator(".cm-lp-mock-block");
  await expect(blocks).toHaveCount(2);
  for (const at of [0, 1]) await expect(blocks.nth(at).frameLocator("iframe").locator("#shown")).toHaveText("Drawn");
  // Long enough for a script to have run, had it been let.
  await page.waitForTimeout(1000);
  for (const at of [0, 1]) await expect(blocks.nth(at).frameLocator("iframe").locator("#shown")).toHaveText("Drawn");
  expect(asked).toEqual([]);

  await blocks.nth(0).getByRole("button", { name: "Run" }).click();
  await expect(blocks.nth(0).frameLocator("iframe").locator("#shown")).toHaveText("Ran");
  await blocks.nth(0).frameLocator("iframe").locator("#typed").fill("hello");
  await expect(blocks.nth(1).frameLocator("iframe").locator("#shown")).toHaveText("Drawn");

  await blocks.nth(1).getByRole("button", { name: "Run" }).click();
  await expect(blocks.nth(1).frameLocator("iframe").locator("#shown")).toHaveText("Ran");
});
