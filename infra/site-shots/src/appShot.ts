/**
 * A picture of one page of the Context app, as the person who asked sees it (Dev2, 2026-11-29: "render page on the
 * map page and show what that looks like"). `fetch` with `args: { render: true }` on an AI connection; the gateway
 * asks the control plane for a one-time pass (`apps/convex/functions/renderPasses.ts`) and sends it here.
 *
 * - **The pass goes into the page by script, never in an address.** It is set before the app's first script runs, on
 *   the app's own origin only, and the app's `/render` page signs in with it at once (`apps/mobile/app/render.tsx`).
 *   It is spent on that sign-in, so it is dead before any note's content is on screen.
 * - **The browser stays on the app.** A navigation of the page to any other origin is stopped.
 * - **It keeps nothing.** A fresh browser context per picture; the app is signed out after the picture and the
 *   context closed, and the control plane deletes the session in any case.
 */

export const MIN_SIDE = 320;
export const MAX_WIDTH = 2_000;
export const MAX_HEIGHT = 2_400;
export const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const PHONE_HEIGHT = 844;
/** At or under this width the page is drawn as a phone: touch, mobile layout. */
export const PHONE_MAX_WIDTH = 480;
export const SIGN_IN_TIMEOUT_MS = 20_000;
export const SETTLE_TIMEOUT_MS = 20_000;
/** However quiet it looks, the page gets this long to draw its data. */
export const MIN_SETTLE_MS = 2_500;
/** No request for this long, and no spinner, is "drawn". */
const QUIET_MS = 1_000;
const PASS_SHAPE = /^[0-9a-f]{64}$/;

export interface AppShotRequest {
  origin: string;
  pass: string;
  /** An app path on that origin, `/console/...` or `/mail/...`. */
  to: string;
  width: number;
  height: number;
}

export interface AppShotRequestHandle {
  url(): string;
  isNavigationRequest(): boolean;
  frame(): unknown;
  continue(): Promise<void> | void;
  abort(): Promise<void> | void;
}

export interface AppShotPage {
  setViewport(viewport: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean; hasTouch?: boolean }): Promise<void>;
  evaluateOnNewDocument(source: string): Promise<unknown>;
  setRequestInterception(on: boolean): Promise<void>;
  on(event: "request" | "requestfinished" | "requestfailed", handler: (request: AppShotRequestHandle) => void): unknown;
  mainFrame(): unknown;
  goto(url: string, options: { waitUntil: "domcontentloaded" | "load"; timeout: number }): Promise<unknown>;
  evaluate<T>(source: string): Promise<T>;
  screenshot(options: { type: "png"; encoding: "base64"; fullPage: boolean }): Promise<string | Uint8Array>;
  close(): Promise<void>;
}

export interface AppShotBrowser {
  newPage(): Promise<AppShotPage>;
  close(): Promise<void>;
}

export type AppShotResult =
  | { png: string; width: number; height: number; settled: boolean }
  | { error: string };

function side(value: unknown, fallback: number, most: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_SIDE || value > most) return null;
  return value;
}

/** The app's origin: https, nothing after the host. */
function appOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  if ((url.pathname !== "/" && url.pathname !== "") || url.search !== "" || url.hash !== "") return null;
  return url.origin;
}

/** An app path the gateway built: under `/console/`, `/mail/` or `/org/`, on the same origin, nothing that could leave it. */
export function appPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_000) return null;
  if (!/^\/(?:console|mail|org)\//.test(value) || value.includes("\\") || [...value].some((ch) => ch.charCodeAt(0) < 0x20)) return null;
  try {
    if (new URL(value, "https://app.invalid").origin !== "https://app.invalid") return null;
  } catch {
    return null;
  }
  return value;
}

export function parseAppShotRequest(body: unknown): AppShotRequest | null {
  if (!body || typeof body !== "object") return null;
  const { origin, pass, to, width, height } = body as Record<string, unknown>;
  const o = appOrigin(origin);
  const path = appPath(to);
  if (o === null || path === null || typeof pass !== "string" || !PASS_SHAPE.test(pass)) return null;
  const w = side(width, DEFAULT_WIDTH, MAX_WIDTH);
  if (w === null) return null;
  const h = side(height, w <= PHONE_MAX_WIDTH ? PHONE_HEIGHT : DEFAULT_HEIGHT, MAX_HEIGHT);
  if (h === null) return null;
  return { origin: o, pass, to: path, width: w, height: h };
}

/** The script that hands the app its pass: only on the app's own origin, so no frame from elsewhere sees it. */
export function passScript(origin: string, pass: string, to: string): string {
  return `(() => { if (location.origin !== ${JSON.stringify(origin)} || window.top !== window) return; window.__CONTEXT_RENDER__ = ${JSON.stringify({ pass, to })}; })();`;
}

/** Whether the main page may go to this address: the app's own origin only. */
export function mayNavigate(address: string, origin: string): boolean {
  if (address === "about:blank") return true;
  try {
    return new URL(address).origin === origin;
  } catch {
    return false;
  }
}

/** Where the app's `/render` page is: signing in, signed in (and gone on to the page), or refused. */
const STATE_SOURCE = `(() => (window.__contextRender && window.__contextRender.state) || "waiting")()`;
/** A spinner on screen: React Native Web draws `ActivityIndicator` as a progressbar. */
const BUSY_SOURCE = `(() => [...document.querySelectorAll('[role="progressbar"],[aria-busy="true"]')].some((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }))()`;
const SETTLE_SOURCE = `(async () => {
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  await Promise.all([...document.images].map((img) => img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })));
  return true;
})()`;
const SIGN_OUT_SOURCE = `(async () => { const r = window.__contextRender; if (r && typeof r.signOut === "function") await r.signOut(); return true; })()`;

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return await Promise.race([work.catch(() => fallback), sleep(ms).then(() => fallback)]);
}

export interface AppShotClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: AppShotClock = { now: () => Date.now(), sleep: (ms) => sleep(ms).then(() => undefined) };

export async function appShot(browser: AppShotBrowser, request: AppShotRequest, clock: AppShotClock = realClock): Promise<AppShotResult> {
  const page = await browser.newPage();
  let inflight = 0;
  let lastActivity = clock.now();
  try {
    const phone = request.width <= PHONE_MAX_WIDTH;
    await page.setViewport({ width: request.width, height: request.height, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone });
    await page.evaluateOnNewDocument(passScript(request.origin, request.pass, request.to));
    await page.setRequestInterception(true);
    const main = page.mainFrame();
    page.on("request", (intercepted) => {
      if (intercepted.isNavigationRequest() && intercepted.frame() === main && !mayNavigate(intercepted.url(), request.origin)) {
        void intercepted.abort();
        return;
      }
      inflight += 1;
      lastActivity = clock.now();
      void intercepted.continue();
    });
    const done = () => {
      inflight = Math.max(0, inflight - 1);
      lastActivity = clock.now();
    };
    page.on("requestfinished", done);
    page.on("requestfailed", done);

    await page.goto(`${request.origin}/render`, { waitUntil: "domcontentloaded", timeout: SIGN_IN_TIMEOUT_MS });

    let state = "waiting";
    const signInBy = clock.now() + SIGN_IN_TIMEOUT_MS;
    while (clock.now() < signInBy) {
      state = await within(page.evaluate<string>(STATE_SOURCE), 2_000, "waiting");
      if (state === "shown" || state === "refused") break;
      await clock.sleep(250);
    }
    if (state === "refused") return { error: "the app refused the sign-in pass" };
    if (state !== "shown") return { error: "the app did not sign in in time" };

    const started = clock.now();
    let settled = false;
    while (clock.now() - started < SETTLE_TIMEOUT_MS) {
      await clock.sleep(250);
      if (clock.now() - started < MIN_SETTLE_MS) continue;
      if (inflight > 0 || clock.now() - lastActivity < QUIET_MS) continue;
      if (await within(page.evaluate<boolean>(BUSY_SOURCE), 2_000, false)) continue;
      settled = true;
      break;
    }
    await within(page.evaluate(SETTLE_SOURCE), 3_000, true);
    const shot = await page.screenshot({ type: "png", encoding: "base64", fullPage: false });
    const png = typeof shot === "string" ? shot : base64(shot);
    return { png, width: request.width, height: request.height, settled };
  } finally {
    await within(page.evaluate(SIGN_OUT_SOURCE), 3_000, true);
    await page.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}
