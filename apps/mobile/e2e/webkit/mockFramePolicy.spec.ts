import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * A live mock's frame stays on the sandbox's address: the rule
 * `scripts/web-frame-policy.mjs` writes into the shipped page, in a real engine
 * and with the real Worker (`infra/embed-sandbox`), every address answered here.
 *
 * The first case is the control: the same mock without the rule does leave, so
 * the others cannot pass because nothing loaded.
 */

const APP = "https://context.lc";
const EMBED = "https://context-embed.example.workers.dev";
const OTHER = "https://other.test";
const MOCK = `<p id="shown">Shown</p><script>document.getElementById("shown").dataset.ran = "yes"; setTimeout(() => { location.href = "${OTHER}/page"; }, 500);</script>`;

const load = async (path: string): Promise<Record<string, unknown>> => (await import(pathToFileURL(join(__dirname, "../../../..", path)).href)) as Record<string, unknown>;

/** The app's page, with or without the rule, holding one mock handed over as `mockFrame/widget.ts` does. */
async function openMock(page: Page, ruled: boolean): Promise<string[]> {
  const worker = (await load("infra/embed-sandbox/src/worker.js")).default as { fetch(request: Request, env: unknown): Promise<Response> };
  const withFramePolicy = (await load("scripts/web-frame-policy.mjs")).withFramePolicy as (html: string, origin: string) => string;
  const plain = '<!doctype html><html><head><meta charset="utf-8" /><title>app</title></head><body></body></html>';
  const left: string[] = [];
  await page.context().route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === EMBED) {
      const answer = await worker.fetch(new Request(url), { FRAME_ANCESTORS: APP });
      return route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) });
    }
    if (url.origin === APP) return route.fulfill({ contentType: "text/html", body: ruled ? withFramePolicy(plain, EMBED) : plain });
    left.push(url.origin);
    return route.fulfill({ contentType: "text/html", body: "other" });
  });
  await page.goto(`${APP}/note`);
  await page.evaluate(
    ({ src, html }) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.src = src;
      addEventListener("message", (event) => {
        const data = event.data as { type?: string };
        if (event.source === frame.contentWindow && data?.type === "context-embed:ready") frame.contentWindow?.postMessage({ v: 1, type: "context-embed:render", id: "m1", html }, "*");
        if (data?.type === "context-embed:beat") document.title = "running";
      });
      document.body.append(frame);
    },
    { src: `${EMBED}/v1/frame`, html: MOCK },
  );
  // Drawn and running either way: the rule lets the sandbox itself in.
  await expect(page).toHaveTitle("running");
  return left;
}

test("control: without the rule, the frame goes where its page sends it", async ({ page }) => {
  const left = await openMock(page, false);
  await expect.poll(() => left.length).toBeGreaterThan(0);
});

test("with the rule, a mock runs and its frame reaches no other address", async ({ page }) => {
  const left = await openMock(page, true);
  await page.waitForTimeout(2000);
  expect(left).toEqual([]);
  expect(page.url()).toBe(`${APP}/note`);
});
