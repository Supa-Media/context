/**
 * context-site-shots — a published website page in, pictures and measurements
 * out, nothing kept.
 *
 * `write_note` `site: { action: "screenshot" }` lets an owner's or editor's
 * agent see the site it built at phone, tablet and desktop widths, instead of
 * asking a person to look. The control plane decides who may, which page, and
 * how often (`apps/convex/functions/lib/websites/siteShots.ts`); the gateway
 * then asks this Worker, through a service binding, to photograph that one
 * public address.
 *
 * - **Only the gateway can reach it.** No `workers_dev`, no route, no custom
 *   domain: a service binding is the one way in, so there is no secret to
 *   hold and no address to find.
 * - **It photographs what any visitor sees.** The browser carries no cookie,
 *   token or session: a members-only page would show a sign-in screen, which
 *   is why the control plane only ever names public pages.
 * - **Pictures are not kept.** No KV, R2 or cache of a page. The pictures go
 *   back in the response. One Durable Object per person holds their owner tag
 *   and an alarm, which releases their browser five minutes after its last
 *   use (./idle.ts). A second object, one for the whole Worker, holds the
 *   Browser Use spend totals and the site-block log (./browserUseLedger.ts):
 *   hosts, outcomes and costs, never a page or a path.
 *
 *   POST /shoot   `{ url, sizes? }` → `{ shots, failures }` (see ./shoot.ts)
 *   POST /read    `{ url }` → `{ page }`: title, visible text and links, for
 *                 the texting assistant. A plain request when the site sends
 *                 Markdown or readable HTML (./fetchText.ts); when the site
 *                 refuses this Worker, a Browser Use browser inside its caps
 *                 (./browserUseRead.ts); else a warm browser (./read.ts)
 *   POST /browse  `{ session?, steps, waitMs? }` → `{ session, ran, page }`: one
 *                 browser the texting assistant drives across calls in one
 *                 question (./browse.ts). Its session id is held by the
 *                 gateway's turn and nowhere else; the browser closes itself
 *                 when idle, and nothing in it is kept.
 *   POST /browse/close `{ session }` → closes that browser now.
 *   POST /browse/release `{ owner, holder }` → lets go of the browser's lease
 *                 (./lease.ts): one driver at a time per person's or chat's browser.
 *   POST /browse/generation `{ owner }` → `{ generation, at }`: which generation the person's browser is in
 *                 (./browserUseLedger.ts).
 *   POST /browse/retire `{ owner }` → `{ generation, at, closed }`: "sign Tex out", which starts the next one.
 *   POST /browse/hold `{ owner }` → keeps the person's Browser Use browser up
 *                 fifteen minutes while Tex waits on them (./idle.ts HOLD_MS);
 *                 Cloudflare's browser closes with its question, so it holds nothing.
 *   Any of these with `provider: "browser-use"` drives the person's Browser
 *   Use browser (./browserUseRoute.ts); this Worker does not choose that on
 *   its own. `provider: "browserbase"` is retired (2026-12-09): a browse is
 *   told it is not configured, and a close or release has nothing to do.
 *   POST /browse/log and POST /browse/blocks are the site-block log; the
 *   blocks summary also carries `warnings`, this New York day's and month's
 *   Browser Use spend rows at 50% and 75% of the caps (warn-only).
 *   POST /render  `{ html, width?, height?, allow?, fit? }` → `{ png, width, height,
 *                 blocked }`: a page the texting assistant wrote, as a
 *                 picture, reaching only the addresses in `allow` (./render.ts)
 *   POST /app-shot `{ origin, pass, to, width?, height? }` → `{ png, width, height, settled }`:
 *                 one page of the Context app as the person who asked sees it, signed in
 *                 with a one-time pass and signed out after (./appShot.ts)
 *   POST /view/frame `{ owner }`, /view/input `{ owner, action }`: the
 *   person's own look at, and hands on, that browser, for the Context app's
 *   `/tex/<handle>` page through the gateway (./view.ts). They find a
 *   browser and never start one.
 *   POST /view/status `{ owner }` → `{ running, url? }`: whether that browser
 *   is open, for the Tex page's tile, without connecting to it or taking a
 *   picture (./viewStatus.ts).
 *   anything else 404
 */

import puppeteer from "@cloudflare/puppeteer";
import { DurableObject } from "cloudflare:workers";
import { IdleTimer, type LeaseAnswer } from "./idle";
import { fetchRead } from "./fetchText";
import { readOnBrowserUse } from "./browserUseRead";
import { parseReadRequest, read } from "./read";
import { browseOnBrowserUse, releaseOwnedBrowserUse, type BrowserUseEnv } from "./browserUseRoute";
import { acceptBrowseLog, blockSummary } from "./browserUseLedger";
import { viewBrowser } from "./view";
import { viewStatus } from "./viewStatus";
import { BROWSE_GOTO_TIMEOUT_MS, parseBrowseRequest, runSteps, type BrowsePage } from "./browse";
import { contentWaitOf, waitLog } from "./patience";
import type { Browser, BrowserContext } from "@cloudflare/puppeteer";
import { parseRenderRequest, render, type RenderBrowser } from "./render";
import { appShot, parseAppShotRequest, type AppShotBrowser } from "./appShot";
import { parseShootRequest, shoot, type BrowserLike, type PageLike } from "./shoot";

interface Env extends BrowserUseEnv {
  BROWSER: Parameters<typeof puppeteer.launch>[0];
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** One per person, by owner tag: their browser's five-minute idle alarm (./idle.ts). */
export { BrowserUseLedger } from "./browserUseObject";

export class BrowserIdle extends DurableObject<Env> {
  private timer = new IdleTimer(
    this.ctx.storage,
    async (owner) => await releaseOwnedBrowserUse(this.env, owner, fetch),
    Date.now,
    (fn) => this.ctx.blockConcurrencyWhile(fn),
  );
  async touch(owner: string, ms?: number): Promise<void> {
    await this.timer.touch(owner, ms);
  }
  async claim(holder: string, ms: number): Promise<LeaseAnswer> {
    return await this.timer.claim(holder, ms);
  }
  async release(holder: string): Promise<boolean> {
    return await this.timer.release(holder);
  }
  async alarm(): Promise<void> {
    await this.timer.alarm();
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/browse/blocks") {
      return json(await blockSummary(env));
    }
    if (request.method === "POST" && url.pathname === "/browse/log") {
      return json(await acceptBrowseLog(env, await request.json().catch(() => null)));
    }
    if (request.method === "POST" && (url.pathname === "/browse" || url.pathname === "/browse/close" || url.pathname === "/browse/hold" || url.pathname === "/browse/release" || url.pathname === "/browse/generation" || url.pathname === "/browse/retire")) {
      const body = await request.json().catch(() => null);
      const provider = (body as { provider?: unknown })?.provider;
      // Browserbase is gone (2026-12-09). An older gateway that still names it is told so, as a Worker without its key
      // always told it, and goes on to the next browser; a close or release has nothing to let go.
      if (provider === "browserbase") {
        if (url.pathname === "/browse/close") return json({ closed: true });
        if (url.pathname === "/browse/release") return json({ released: false });
        return json({ error: "browserbase is not configured" }, 501);
      }
      // Only when the gateway names this provider. A site block alone does not.
      if (provider === "browser-use") return await browseOnBrowserUse(env, url.pathname, body, fetch);
      return await browse(env, url.pathname, body);
    }
    if (request.method === "POST" && url.pathname === "/view/status") {
      return await viewStatus(env, await request.json().catch(() => null));
    }
    if (request.method === "POST" && (url.pathname === "/view/frame" || url.pathname === "/view/input")) {
      return await viewBrowser(env, url.pathname, await request.json().catch(() => null));
    }
    if (request.method === "POST" && url.pathname === "/render") {
      const parsed = parseRenderRequest(await request.json().catch(() => null));
      if (parsed === null) return json({ error: "a page of HTML and a size within bounds are required" }, 400);
      let browser: BrowserLike;
      try {
        browser = await warmContext(env);
      } catch (error) {
        return launchFailed(error);
      }
      const started = Date.now();
      try {
        const result = await render(browser as unknown as RenderBrowser, parsed);
        // Sizes and timing only: never the page or an address.
        console.log(JSON.stringify({ event: "site_shots_render", width: parsed.width, height: parsed.height, blocked: result.blocked.length, ms: Date.now() - started }));
        return json(result);
      } catch {
        return json({ error: "that page could not be drawn" }, 502);
      }
    }
    if (request.method === "POST" && url.pathname === "/app-shot") {
      const parsed = parseAppShotRequest(await request.json().catch(() => null));
      if (parsed === null) return json({ error: "an app origin, a pass, an app path and a size within bounds are required" }, 400);
      let browser: BrowserLike;
      try {
        browser = await warmContext(env);
      } catch (error) {
        return launchFailed(error);
      }
      const started = Date.now();
      try {
        const result = await appShot(browser as unknown as AppShotBrowser, parsed);
        // Sizes, outcome and timing only: never the pass, the page or an address.
        console.log(JSON.stringify({ event: "site_shots_app_shot", width: parsed.width, height: parsed.height, ok: "png" in result, settled: "png" in result ? result.settled : null, ms: Date.now() - started }));
        return "png" in result ? json(result) : json(result, 502);
      } catch {
        return json({ error: "that page could not be drawn" }, 502);
      }
    }
    if (request.method !== "POST" || (url.pathname !== "/shoot" && url.pathname !== "/read")) {
      return new Response(null, { status: 404 });
    }
    const body = await request.json().catch(() => null);
    const shootRequest = url.pathname === "/shoot" ? parseShootRequest(body) : null;
    const readRequest = url.pathname === "/read" ? parseReadRequest(body) : null;
    if (shootRequest === null && readRequest === null) return json({ error: "a public https address is required" }, 400);
    if (readRequest !== null) return await readPage(env, readRequest.url);
    let browser: BrowserLike;
    try {
      browser = (await puppeteer.launch(env.BROWSER)) as unknown as BrowserLike;
    } catch (error) {
      return launchFailed(error);
    }
    return json(await shoot(browser, shootRequest!));
  },
};

/** Out of browsers for the account, or Browser Rendering is not on it. */
function launchFailed(error: unknown): Response {
  console.error(JSON.stringify({ event: "site_shots_launch_failed", reason: String(error).slice(0, 200) }));
  return json({ error: "no browser is free right now; try again in a minute" }, 503);
}

/**
 * How long an idle reading browser stays up for the next read. Starting one
 * is most of a slow read, and one question's reads come seconds apart; idle
 * time is billed as browser time, so this is minutes, not the ten allowed.
 * Not exported: the entry module exports only its handler.
 */
const KEEP_WARM_MS = 180_000;

async function readPage(env: Env, url: string): Promise<Response> {
  const started = Date.now();
  // The person's address and the page's text stay out of the log.
  const log = (via: string) => console.log(JSON.stringify({ event: "site_shots_read", via, ms: Date.now() - started }));
  // A failed read by codes only: where the ladder stopped, whether the plain fetch was turned away, how Browser Use went.
  const failed = (stage: "launch" | "browser") =>
    console.log(JSON.stringify({ event: "site_shots_read_failed", stage, refused: fast.refused, browserUse, ms: Date.now() - started }));
  const fast = await fetchRead(url);
  if (fast.page !== null) {
    log(fast.page.via);
    return json({ page: fast.page });
  }
  let browserUse: string | null = null;
  if (fast.refused) {
    const again = await readOnBrowserUse(env, url);
    browserUse = again.outcome;
    if (again.page !== null) {
      log("browser_use");
      return json({ page: again.page });
    }
  }
  let browser: BrowserLike;
  try {
    browser = await warmContext(env);
  } catch (error) {
    failed("launch");
    return launchFailed(error);
  }
  try {
    const page = await read(browser, url);
    log("browser");
    return json({ page });
  } catch {
    // The reason can quote the page; the gateway only needs to know it failed.
    failed("browser");
    return json({ error: "that page could not be read" }, 502);
  }
}

/**
 * A fresh browser context in a warm browser: an idle reading browser if one is
 * up, else a new one kept alive for the next read. The context is the
 * isolation: it starts with no cookie, storage or cache from any earlier read,
 * and closing it leaves the browser up for the next one. Two reads that race
 * for the same idle browser cannot both connect; the loser launches its own.
 */
async function warmContext(env: Env): Promise<BrowserLike> {
  let browser: Browser | null = null;
  try {
    for (const session of await puppeteer.sessions(env.BROWSER)) {
      if (session.connectionId) continue;
      let candidate: Browser;
      try {
        candidate = await puppeteer.connect(env.BROWSER, session.sessionId);
      } catch {
        // Taken by another read a moment ago; try the next.
        continue;
      }
      // A browser someone is driving (`/browse`) has a page open on a site;
      // a reading browser's own pages are blank between reads. Leave it be.
      const pages = await candidate.pages().catch(() => []);
      if (pages.some((page) => page.url() !== "about:blank")) {
        await candidate.disconnect().catch(() => undefined);
        continue;
      }
      browser = candidate;
      break;
    }
  } catch {
    // Listing sessions failed: launch instead.
  }
  browser ??= await puppeteer.launch(env.BROWSER, { keep_alive: KEEP_WARM_MS });
  const warm = browser;
  let context: BrowserContext;
  try {
    context = await warm.createBrowserContext();
  } catch (error) {
    await warm.close().catch(() => undefined);
    throw error;
  }
  return {
    newPage: async () => (await context.newPage()) as unknown as PageLike,
    async close() {
      await context.close().catch(() => undefined);
      await warm.disconnect().catch(() => undefined);
    },
  };
}

/**
 * How long a driven browser waits, idle, for the assistant's next call. The
 * most Browser Rendering allows; a question's calls come seconds apart, and
 * the gateway closes it when the question is answered.
 */
const BROWSE_KEEP_ALIVE_MS = 600_000;

async function browse(env: Env, path: string, body: unknown): Promise<Response> {
  const session = typeof (body as { session?: unknown })?.session === "string" ? (body as { session: string }).session : null;
  if (path === "/browse/hold") return json({ held: false });
  if (path === "/browse/close") {
    if (session === null || !/^[A-Za-z0-9-]{8,80}$/.test(session)) return json({ error: "a session is required" }, 400);
    const browser = await puppeteer.connect(env.BROWSER, session).catch(() => null);
    await browser?.close().catch(() => undefined);
    return json({ closed: true });
  }
  const parsed = parseBrowseRequest(body);
  if (parsed === null) return json({ error: "those steps could not be read" }, 400);
  let browser: Browser;
  if (parsed.session !== null) {
    const connected = await connectWithRetry(env, parsed.session);
    if (connected === null) return json({ error: "that browser has closed" }, 410);
    browser = connected;
  } else {
    try {
      browser = await puppeteer.launch(env.BROWSER, { keep_alive: BROWSE_KEEP_ALIVE_MS });
    } catch (error) {
      return launchFailed(error);
    }
  }
  const started = Date.now();
  try {
    const page = (await browser.pages())[0] ?? (await browser.newPage());
    if (parsed.session === null) await page.setViewport({ width: 1280, height: 860 });
    page.setDefaultTimeout(BROWSE_GOTO_TIMEOUT_MS);
    const result = await runSteps(page as unknown as BrowsePage, parsed.steps, { waitMs: contentWaitOf(body) });
    // Step kinds and timing only: never an address, a word typed or the page.
    const ok = result.ran.every((r) => r.ok);
    console.log(JSON.stringify({ event: "site_shots_browse", provider: "cloudflare", steps: parsed.steps.map((s) => s.do), ok, ms: Date.now() - started, ...waitLog(result.page) }));
    return json({ provider: "cloudflare", session: browser.sessionId(), ms: Date.now() - started, ...result });
  } catch {
    return json({ session: browser.sessionId(), error: "the browser could not do that" }, 502);
  } finally {
    await browser.disconnect().catch(() => undefined);
  }
}

/** A browser takes one connection at a time; a read may hold it for a moment. */
async function connectWithRetry(env: Env, session: string): Promise<Browser | null> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await puppeteer.connect(env.BROWSER, session);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  return null;
}
