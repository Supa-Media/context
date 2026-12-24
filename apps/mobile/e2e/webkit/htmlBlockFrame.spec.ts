import { expect, test, type Frame, type Page } from "@playwright/test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * AN AUTHOR'S HTML CANNOT RUN, REACH THE SESSION, OR LEAVE ITS BOX.
 *
 * Bug Basher's list for SUPA-286 (raw HTML items 1, 2, 6 and 9), in a real
 * engine against the real Worker (`infra/embed-sandbox`), answered by
 * `page.route` at an address of its own. The app is a stand-in page holding a
 * made-up session and doing what `mockFrame/still.ts` does;
 * `__tests__/livePreview/htmlBlock.test.ts` holds that the app does that.
 *
 * The first test is the control: the same markup in a live mock's frame, where
 * scripts are allowed, does run. Without it the others could pass because
 * nothing loaded.
 *
 * Sabotage record (Chromium, applied, seen failing, reverted): the inner frame
 * given `allow-scripts` fails every test but the control; `frame-src *` fails
 * "nothing is fetched" and "links and forms go nowhere".
 */

const APP = "https://context.lc";
const EMBED = "https://context-embed.example.workers.dev";
const EVIL = "https://evil.test";

/** Kept apart: WebKit draws a video's own controls from `blob:` pictures it makes itself, which would hide a real one. */
const VIDEO = `<video src="${EVIL}/video" autoplay controls></video>`;

const HOSTILE = `
<h1 id="shown">Shown</h1>
<script>document.documentElement.dataset.ran = "script"</script>
<img src="x" onerror="document.documentElement.dataset.ran = 'onerror'">
<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" onload="document.documentElement.dataset.ran = 'onload'">
<svg onload="document.documentElement.dataset.ran = 'svg'"></svg>
<details open ontoggle="document.documentElement.dataset.ran = 'toggle'"><summary>s</summary></details>
<style>@import url("${EVIL}/import.css"); #shown { background: url("${EVIL}/css.png") } @font-face { font-family: f; src: url("${EVIL}/font.woff2") } h1 { font-family: f }</style>
<link rel="stylesheet" href="${EVIL}/link.css">
<img src="${EVIL}/pixel.png">
<iframe src="${EVIL}/frame"></iframe>
<iframe srcdoc="<script>top.postMessage('nested', '*')</script>"></iframe>
<object data="${EVIL}/object"></object><embed src="${EVIL}/embed">
<base href="${EVIL}/">
<meta http-equiv="refresh" content="0;url=${EVIL}/refresh">
<a id="js" href="javascript:document.documentElement.dataset.ran='link'">js</a>
<a id="self" href="${EVIL}/self">self</a>
<a id="top" href="${EVIL}/top" target="_top">top</a>
<a id="parent" href="${EVIL}/parent" target="_parent">parent</a>
<a id="popup" href="${EVIL}/popup" target="_blank">popup</a>
<form action="${EVIL}/form" method="post"><input name="q" value="1"><button id="submit">send</button></form>
<form action="${EVIL}/formtop" target="_top"><button id="submittop">send</button></form>
<div id="cover" style="position:fixed;inset:0;z-index:2147483647;background:red;pointer-events:none"></div>`;

/** `evil`: every request that is not the app's page or our own, whatever its scheme. */
type Reached = { evil: string[]; messages: unknown[] };

/** The app's page, signed in with a made-up session, framing `path` on the separate address and handing it `html`. */
async function openApp(page: Page, path: string, message: Record<string, unknown>): Promise<Reached> {
  const reached: Reached = { evil: [], messages: [] };
  const module: unknown = await import(pathToFileURL(join(__dirname, "../../../../infra/embed-sandbox/src/worker.js")).href);
  const worker = (module as { default: { fetch(request: Request, env: unknown): Promise<Response> } }).default;
  await page.context().route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === EMBED) {
      const answer = await worker.fetch(new Request(url), { FRAME_ANCESTORS: APP });
      return route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) });
    }
    if (url.origin === APP) {
      return route.fulfill({
        contentType: "text/html",
        headers: { "Set-Cookie": "session=made-up-secret; Path=/" },
        body: `<!doctype html><title>app</title><button id="share" style="position:absolute;top:8px;left:8px">Share</button><div id="box" style="position:absolute;top:80px;left:20px;width:360px;height:240px;overflow:hidden"></div>`,
      });
    }
    reached.evil.push(url.href);
    return route.fulfill({ contentType: "text/html", body: "evil" });
  });
  await page.exposeFunction("heard", (data: unknown) => void reached.messages.push(data));
  await page.goto(`${APP}/note`);
  await page.evaluate(
    ({ src, message }) => {
      localStorage.setItem("token", "made-up-secret");
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.style.cssText = "width:100%;height:100%;border:0";
      frame.src = src;
      addEventListener("message", (event) => {
        const data = event.data as { type?: string };
        void (window as unknown as { heard(data: unknown): void }).heard(event.data);
        if (event.source === frame.contentWindow && data?.type === "context-embed:ready") frame.contentWindow?.postMessage(message, "*");
      });
      document.getElementById("box")!.append(frame);
    },
    { src: `${EMBED}${path}`, message: { v: 1, ...message } },
  );
  return reached;
}

/** The frame the author's HTML is in, once it is drawn. */
async function authorFrame(page: Page): Promise<Frame> {
  await expect.poll(async () => {
    for (const frame of page.frames()) if (await frame.locator("#shown").count().catch(() => 0)) return true;
    return false;
  }).toBe(true);
  for (const frame of page.frames()) if (await frame.locator("#shown").count().catch(() => 0)) return frame;
  throw new Error("the block was not drawn");
}

const openBlock = (page: Page, html = HOSTILE) => openApp(page, "/v1/still", { type: "context-embed:still", html });

test("control: a live mock's frame still runs its scripts, so this markup can tell", async ({ page }) => {
  // Without the refresh: a live mock may take its own frame elsewhere, and WebKit does before this can look.
  const html = HOSTILE.replace(/<meta http-equiv="refresh"[^>]*>/, "");
  expect(html).not.toBe(HOSTILE);
  await openApp(page, "/v1/frame", { type: "context-embed:render", id: "m1", html });
  const frame = await authorFrame(page);
  await expect.poll(() => frame.evaluate(() => document.documentElement.dataset.ran ?? "")).not.toBe("");
});

test("no script, handler or javascript: link runs, and nothing is fetched", async ({ page }) => {
  const reached = await openBlock(page);
  const frame = await authorFrame(page);
  await frame.locator("#js").dispatchEvent("click");
  await page.waitForTimeout(1500);
  expect(await frame.evaluate(() => document.documentElement.dataset.ran ?? "nothing")).toBe("nothing");
  // Nothing spoke but our own page, once: not the author's HTML, nor a frame inside it.
  expect(reached.messages).toEqual([{ v: 1, type: "context-embed:ready" }]);
  expect(reached.evil).toEqual([]);
});

test("a video is not fetched either", async ({ page }) => {
  const reached = await openBlock(page, `<h1 id="shown">Shown</h1>${VIDEO}`);
  await authorFrame(page);
  await page.waitForTimeout(1000);
  // A `blob:null` address is the browser's own memory, made for the controls; anything else is a fetch.
  expect(reached.evil.filter((url) => !url.startsWith("blob:null/"))).toEqual([]);
  expect(reached.messages).toEqual([{ v: 1, type: "context-embed:ready" }]);
});

test("links and forms go nowhere: not the block, the page round it, the app, or a new tab", async ({ page }) => {
  const reached = await openBlock(page);
  const frame = await authorFrame(page);
  const popups: string[] = [];
  page.context().on("page", (opened) => popups.push(opened.url()));
  for (const id of ["top", "parent", "popup", "submit", "submittop", "self"]) {
    await frame.locator(`#${id}`).evaluate((node) => (node as HTMLElement).click()).catch(() => undefined);
    await page.waitForTimeout(250);
    expect(page.url(), id).toBe(`${APP}/note`);
  }
  expect(popups).toEqual([]);
  expect(reached.evil).toEqual([]);
});

test("the block has no session: an opaque origin, no cookies, no storage, no way to the app", async ({ page }) => {
  await openBlock(page);
  const frame = await authorFrame(page);
  // Asked from inside as a script would, if one could run.
  const seen = await frame.evaluate(() => {
    const attempt = (read: () => unknown): string => {
      try {
        return `read ${String(read())}`;
      } catch (error) {
        return (error as Error).name;
      }
    };
    return {
      origin: self.origin,
      cookie: attempt(() => document.cookie),
      wrote: attempt(() => (document.cookie = "session=stolen; path=/")).length > 0,
      storage: attempt(() => localStorage.getItem("token")),
      parent: attempt(() => parent.document.title),
      top: attempt(() => top!.document.title),
    };
  });
  // Chromium refuses the read; WebKit answers with nothing. Either way there is no cookie to be had.
  expect(["SecurityError", "read "]).toContain(seen.cookie);
  expect(seen).toMatchObject({ origin: "null", storage: "SecurityError", parent: "SecurityError", top: "SecurityError" });
  // The controls: the session is there to be read, from the app, and is not what the block tried to make it.
  expect(await page.evaluate(() => [document.cookie, localStorage.getItem("token")])).toEqual(["session=made-up-secret", "made-up-secret"]);
});

test("a cover the size of the screen stays in its box, and the app's button is still on top", async ({ page }) => {
  await openBlock(page);
  await authorFrame(page);
  expect(await page.evaluate(() => {
    const share = document.getElementById("share")!.getBoundingClientRect();
    return document.elementFromPoint(share.x + share.width / 2, share.y + share.height / 2)?.id;
  })).toBe("share");
  const frame = (await page.locator("#box iframe").boundingBox())!;
  expect([frame.x, frame.y, frame.width, frame.height]).toEqual([20, 80, 360, 240]);
});

test("the author's frame is the one with the empty sandbox", async ({ page }) => {
  await openBlock(page);
  const frame = await authorFrame(page);
  const element = await frame.frameElement();
  expect(await element.getAttribute("sandbox")).toBe("");
  expect(await element.getAttribute("src")).toBeNull();
  expect(frame.parentFrame()?.url()).toBe(`${EMBED}/v1/still`);
});
