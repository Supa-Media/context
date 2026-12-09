/**
 * A page a site refused to send this Worker, read again in a Browser Use
 * browser: Browser Use's network and residential proxy, so a site that turns
 * away a Cloudflare address often sends it the page.
 *
 * This replaced Browserbase's Fetch API (2026-12-09) so Browserbase can be
 * cancelled once Tex browses on Browser Use (`projects/browser-use-switch`).
 * It runs through `browseOnBrowserUse`, so the same caps bind it: our day and
 * month books first, then the vendor balance, both failing closed; one minute
 * of browser at most; the session stopped and charged when the read ends.
 *
 * The browser carries nothing of anyone's: no profile, no jar, no sign-in,
 * and it is never kept for a next step. One fixed owner tag stands for every
 * read, since a read belongs to no person's browser and is never recalled.
 * The page is read as `./read.ts` reads one in Cloudflare's browser.
 */

import { attachPage, cdpPage, connectCdp } from "./cdp";
import { browserUseConfigured, type BrowserUseSession } from "./browserUse";
import { browseOnBrowserUse, type BrowserUseEnv, type Drive } from "./browserUseRoute";
import { read, type PageRead } from "./read";
import type { BrowserLike } from "./shoot";

/** The owner tag every read runs under. Hex, as `OWNER_TAG` asks; no person's tag is all zeros. */
export const READ_OWNER = "0".repeat(32);

/** One browser minute: a read waits at most twenty seconds for the page and a few for its frames. */
export const READ_CAPS = Object.freeze({ jobMinutes: 1 });

/** Reads `url` in the session's browser. Tests replace this; production uses `readOverCdp`. */
export type ReadOnSession = (session: BrowserUseSession, url: string, fetcher: typeof fetch) => Promise<PageRead>;

/** What happened, by code only: the address and the page stay out of every log. */
export type ReadOutcome = "read" | "not_configured" | "refused" | "failed";

export async function readOnBrowserUse(
  env: BrowserUseEnv,
  url: string,
  fetcher: typeof fetch = fetch,
  readOn: ReadOnSession = readOverCdp,
): Promise<{ page: PageRead | null; outcome: ReadOutcome }> {
  if (!browserUseConfigured(env)) return { page: null, outcome: "not_configured" };
  let got: PageRead | null = null;
  const drive: Drive = async (session, _body, driveFetcher) => {
    const page = await readOn(session, url, driveFetcher);
    got = page;
    return { ran: [{ do: "goto", ok: true }, { do: "read", ok: true }], page: { url: page.url }, captcha: null, captchaKind: null, invisibleCaptcha: false, jar: null };
  };
  const body = { owner: READ_OWNER, steps: [{ do: "goto", url }, { do: "read" }], keep: false, caps: READ_CAPS };
  let response: Response;
  try {
    response = await browseOnBrowserUse(env, "/browse", body, fetcher, drive);
  } catch {
    return { page: null, outcome: "failed" };
  }
  const answer = (await response.json().catch(() => null)) as { fallbackRefused?: unknown } | null;
  if (answer?.fallbackRefused === true) return { page: null, outcome: "refused" };
  if (!response.ok || got === null) return { page: null, outcome: "failed" };
  return { page: got, outcome: "read" };
}

/** `./read.ts` over the session's CDP socket: one tab, read once, the socket closed after. */
export async function readOverCdp(session: BrowserUseSession, url: string, fetcher: typeof fetch): Promise<PageRead> {
  const cdp = await connectCdp(session.cdpUrl, fetcher);
  try {
    const page = await cdpPage(cdp, await attachPage(cdp));
    const browser: BrowserLike = {
      newPage: async () => ({
        // `read` asks for networkidle2; the CDP page has no networkidle0, so that would wait as networkidle2.
        goto: (to, options) => page.goto(to, { ...options, waitUntil: options.waitUntil === "networkidle0" ? "networkidle2" : options.waitUntil }),
        evaluate: (source) => page.evaluate(source),
        // `read` neither sizes, waits on a selector, photographs nor listens; the tab closes with the session.
        setViewport: async () => undefined,
        waitForSelector: async () => undefined,
        screenshot: (options) => page.screenshot({ ...options, fullPage: false }),
        on: () => undefined,
        close: async () => undefined,
      }),
      close: async () => undefined,
    };
    return await read(browser, url);
  } finally {
    // The socket closing is not the cloud stop; `browseOnBrowserUse` stops and charges the session.
    cdp.close();
  }
}
