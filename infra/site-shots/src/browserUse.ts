/**
 * Browser Use's browser-session API, and nothing else.
 *
 * Tex drives the browser over CDP. The V4 agent and task APIs are not called:
 * those add a model charge on top of browser time. Buying credits and turning
 * on auto-recharge are not called either; auto-recharge stays off.
 *
 * Disconnecting CDP does not stop a session. `stopBrowser` is the stop
 * (`PATCH /api/v4/browsers/{id}` with `{ action: "stop" }`). The live-view
 * URL on the create response is never read out of this file.
 */

export interface BrowserUseKey {
  BROWSER_USE_API_KEY?: string;
}

const ORIGIN = "https://api.browser-use.com";
const ID = /^[A-Za-z0-9-]{8,80}$/;

/** The only vendor calls this Worker makes. Anything else, including a credit purchase, is refused before `fetch`. */
export function browserUseAllowed(method: string, path: string): boolean {
  if (method === "GET" && path === "/api/v2/billing/account") return true;
  if (method === "POST" && path === "/api/v4/browsers") return true;
  if (method === "PATCH" && /^\/api\/v4\/browsers\/[A-Za-z0-9-]{8,80}$/.test(path)) return true;
  // Turn the residential proxy off on a browser that is already running.
  // Create-time null does not reliably do that.
  if (method === "PATCH" && /^\/api\/v4\/browsers\/[A-Za-z0-9-]{8,80}\/proxy$/.test(path)) return true;
  // A standalone browser's cost is on the browser itself (`browserCost`,
  // `proxyCost`, `proxyUsedMb`). `/api/v4/sessions/{id}/cost` is an agent
  // session, and a browser we started has none.
  if (method === "GET" && /^\/api\/v4\/browsers\/[A-Za-z0-9-]{8,80}$/.test(path)) return true;
  return false;
}

export function browserUseConfigured(env: BrowserUseKey): boolean {
  return typeof env.BROWSER_USE_API_KEY === "string" && env.BROWSER_USE_API_KEY.length > 0;
}

async function call(env: BrowserUseKey, method: string, path: string, body: unknown, fetcher: typeof fetch): Promise<Response> {
  if (!browserUseAllowed(method, path)) throw new Error("browser-use call refused");
  const headers: Record<string, string> = { "X-Browser-Use-API-Key": env.BROWSER_USE_API_KEY ?? "" };
  if (body !== undefined) headers["content-type"] = "application/json";
  return await fetcher(`${ORIGIN}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
}

export interface BrowserUseSession {
  id: string;
  /** Kept inside this Worker. Never returned to the gateway or a person. */
  cdpUrl: string;
}

/** Thrown when the profile asked for is not at Browser Use any more (a 404 on create). */
export const PROFILE_GONE = "browser-use profile gone";

/**
 * A new browser. `minutes` is the vendor timeout (1–15 here). `profile` is
 * the owner's saved Browser Use profile (`profileId`), made and released by
 * the control plane: it keeps the sign-ins, the way a Browserbase Context
 * does there. A Browserbase profile is never sent here; neither vendor opens
 * the other's. With no profile, the sealed jar is what moves, applied over
 * CDP by the caller. A profile Browser Use no longer has throws `PROFILE_GONE`.
 *
 * `proxyCountryCode` is omitted. `start_remote_daemon()` posts `{}`, and the
 * documented default is the US residential proxy. Sending `"us"` is that
 * default, and it is what failed Air France with `net::ERR_SOCKS_CONNECTION_FAILED`.
 * Sending `null` is the documented create-time disable, and a lab run still
 * saw the SOCKS proxy. Turning it off is `disableBrowserProxy`.
 */
export async function createBrowser(env: BrowserUseKey, minutes: number, owner: string, fetcher: typeof fetch = fetch, profile: string | null = null): Promise<BrowserUseSession> {
  const timeout = Math.min(15, Math.max(1, Math.round(minutes)));
  const profileId = profile !== null && ID.test(profile) ? profile : null;
  const response = await call(env, "POST", "/api/v4/browsers", { timeout, metadata: { owner }, ...(profileId !== null ? { profileId } : {}) }, fetcher);
  if (response.status === 404 && profileId !== null) throw new Error(PROFILE_GONE);
  if (!response.ok) throw new Error(`browser-use ${response.status}${await vendorReason(response)}`);
  const body = (await response.json().catch(() => null)) as { id?: unknown; cdpUrl?: unknown } | null;
  const id = typeof body?.id === "string" && ID.test(body.id) ? body.id : "";
  // No usable id: nothing to stop, and nothing is fetched from the CDP url.
  if (!id) throw new Error("browser-use gave no session no_id");
  const cdpUrl = await socketUrl(body?.cdpUrl, fetcher);
  if (!cdpUrl) {
    const shape = cdpShape(body?.cdpUrl);
    console.log(JSON.stringify({ event: "site_shots_browser_use_cdp_refused", shape }));
    // The vendor started a browser we cannot drive: stop it, or it bills until its timeout.
    await stopBrowser(env, id, fetcher).catch(() => console.log(JSON.stringify({ event: "site_shots_browser_use_stop_failed" })));
    throw new Error(`browser-use gave no session ${shape}`);
  }
  return { id, cdpUrl };
}

/** Browser Use's CDP hosts are `<id>.cdp.browser-use.com`, `<id>.cdp1.browser-use.com` and the like: a subdomain of this, matched with its leading dot. */
const CDP_HOST_SUFFIX = ".browser-use.com";
const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** The most of a `/json/version` body that is read. Chrome's is a few hundred bytes. */
export const VERSION_BODY_MAX = 4096;

/**
 * The parsed CDP url when it is one this Worker may open, else null: https or wss, a Browser Use host
 * (a subdomain of `browser-use.com`, never a lookalike such as `evilbrowser-use.com`), no user or password,
 * the default port, and not localhost or an IP. Checked before anything is fetched from it.
 */
export function vendorCdpUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  if (!/^(?:https|wss):\/\//i.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "wss:") return null;
  if (url.username !== "" || url.password !== "" || url.port !== "") return null;
  const host = url.hostname.toLowerCase();
  if (!HOST.test(host) || /^[\d.]+$/.test(host) || host === "localhost" || host.endsWith(".localhost")) return null;
  if (!host.endsWith(CDP_HOST_SUFFIX) || host.length === CDP_HOST_SUFFIX.length) return null;
  return url;
}

/**
 * The WebSocket this Worker drives the browser over, from the CDP url the vendor answered, or "". Only a url
 * `vendorCdpUrl` accepts is used, rebuilt from its parsed parts. A `wss://` url is the socket. API v4 answers
 * `https://` (staging, 2026-12-04: every create refused as `cdp_https`): its `/json/version` (no redirect
 * followed, at most `VERSION_BODY_MAX` bytes read) names the DevTools endpoint, trusted only on the same host and
 * only as `wss://`; without one, the url itself is the socket (`connectCdp` asks it over https with an Upgrade).
 */
async function socketUrl(value: unknown, fetcher: typeof fetch): Promise<string> {
  const base = vendorCdpUrl(value);
  if (!base) return "";
  const asSocket = `wss://${base.host}${base.pathname}${base.search}`;
  if (base.protocol === "wss:") return asSocket;
  try {
    const version = await fetcher(`${base.origin}${base.pathname.replace(/\/+$/, "")}/json/version`, { redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!version.ok) return asSocket;
    const text = await boundedText(version, VERSION_BODY_MAX);
    if (text === null) return asSocket;
    const named = (JSON.parse(text) as { webSocketDebuggerUrl?: unknown } | null)?.webSocketDebuggerUrl;
    const endpoint = vendorCdpUrl(named);
    if (!endpoint || endpoint.protocol !== "wss:" || endpoint.host !== base.host) return asSocket;
    return `wss://${endpoint.host}${endpoint.pathname}${endpoint.search}`;
  } catch {
    return asSocket;
  }
}

/** The body as text when it is at most `max` bytes, else null; the rest is never read. */
async function boundedText(response: Response, max: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** The form of a CDP url this Worker could not use, never the url itself (it can open the browser). */
function cdpShape(value: unknown): string {
  if (value === null || value === undefined || value === "") return "cdp_null";
  if (typeof value !== "string") return "cdp_other";
  // https or wss, but not a Browser Use host on the default port with no user: refused before any fetch.
  if (/^(?:https|wss):\/\//i.test(value)) return "cdp_host";
  if (/^ws:\/\//i.test(value)) return "cdp_ws";
  return "cdp_other";
}

/**
 * The reason codes Browser Use documents on a refused create: `PaymentRequiredReason` in its v4 OpenAPI spec
 * (docs.browser-use.com/cloud/openapi/v4.json, read 2026-12-04), the 402 body's `reason`. Its other refusals (403,
 * 404, 422, 429, 503) carry prose only, so they are said by their status alone.
 */
export const VENDOR_REASONS = [
  "insufficient_credits",
  "profile_limit_reached",
  "api_key_monthly_spend_limit_reached",
  "payment_failed",
  "cost_limit_reached",
  "wallet_insufficient_balance",
] as const;

/**
 * The vendor's documented reason code on a refused create, as " <code>", or "". Only a code in `VENDOR_REASONS` is
 * kept: never its message, which may name the key or the account, and never another token, however code-like.
 */
async function vendorReason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { reason?: unknown; detail?: { reason?: unknown } } | null;
  const reason = body?.detail?.reason ?? body?.reason;
  return typeof reason === "string" && (VENDOR_REASONS as readonly string[]).includes(reason) ? ` ${reason}` : "";
}

/**
 * No residential proxy, on a browser that is already running.
 * `PATCH /api/v4/browsers/{id}/proxy` with `{"mode":"direct"}`. Tabs and
 * cookies stay. A false result means the proxy was not changed.
 */
export async function disableBrowserProxy(env: BrowserUseKey, id: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!ID.test(id)) return false;
  const response = await call(env, "PATCH", `/api/v4/browsers/${id}/proxy`, { mode: "direct" }, fetcher);
  return response.ok;
}

/** Stop the cloud browser. A 404 means it has already ended. Closing the CDP socket is not this. */
export async function stopBrowser(env: BrowserUseKey, id: string, fetcher: typeof fetch = fetch): Promise<void> {
  if (!ID.test(id)) throw new Error("browser-use call refused");
  const response = await call(env, "PATCH", `/api/v4/browsers/${id}`, { action: "stop" }, fetcher);
  if (response.ok || response.status === 404) return;
  throw new Error(`browser-use stop ${response.status}`);
}

/** `totalCreditsBalanceUsd` from `GET /api/v2/billing/account`. Throws when the call fails or the field is missing. */
export async function creditBalanceUsd(env: BrowserUseKey, fetcher: typeof fetch = fetch): Promise<number> {
  const response = await call(env, "GET", "/api/v2/billing/account", undefined, fetcher);
  if (!response.ok) throw new Error(`browser-use balance ${response.status}`);
  const body = (await response.json().catch(() => null)) as { totalCreditsBalanceUsd?: unknown } | null;
  const raw = body?.totalCreditsBalanceUsd;
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isFinite(n)) throw new Error("browser-use balance missing");
  return n;
}

export interface SessionCost {
  totalUsd: number;
  proxyMb: number;
  bytes: number;
  /** True when the vendor did not say, and `totalUsd` is the elapsed-time estimate. */
  estimated?: boolean;
}

/** What the stopped browser cost. Null when the browser object has no numbers. */
export async function sessionCost(env: BrowserUseKey, id: string, fetcher: typeof fetch = fetch): Promise<SessionCost | null> {
  if (!ID.test(id)) return null;
  try {
    const response = await call(env, "GET", `/api/v4/browsers/${id}`, undefined, fetcher);
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as { browserCost?: unknown; proxyCost?: unknown; proxyUsedMb?: unknown } | null;
    const browserCost = money(body?.browserCost);
    const proxyCost = money(body?.proxyCost);
    if (browserCost === null && proxyCost === null) return null;
    const totalUsd = (browserCost ?? 0) + (proxyCost ?? 0);
    const mb = money(body?.proxyUsedMb) ?? 0;
    return { totalUsd, proxyMb: mb, bytes: Math.round(mb * 1024 * 1024) };
  } catch {
    return null;
  }
}

function money(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Published browser time: 50 browsers for one hour is $3, so one browser-hour is $0.06. */
const BROWSER_HOUR_USD = 0.06;

/**
 * What to charge when neither the browser object nor the balance drop can be
 * read. Elapsed minutes at $0.06 an hour, plus $0.01, so the day's cap still
 * binds. A zero that was actually read is not this.
 */
export function estimatedSessionUsd(elapsedMs: number): number {
  const minutes = (Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0) / 60_000;
  return Math.round((minutes * (BROWSER_HOUR_USD / 60) + 0.01) * 1_000_000) / 1_000_000;
}

/**
 * Spend to record for a stopped browser. The browser object's own costs when
 * they are above zero; otherwise the drop in `totalCreditsBalanceUsd` from
 * before the session to after the stop. When neither number can be read, the
 * charge is `estimatedSessionUsd`, not zero and not the whole day.
 */
export async function sessionSpend(env: BrowserUseKey, id: string, balanceBefore: number | null, elapsedMs: number, fetcher: typeof fetch = fetch): Promise<SessionCost> {
  const listed = await sessionCost(env, id, fetcher);
  if (listed && listed.totalUsd > 0) return listed;
  if (balanceBefore !== null) {
    try {
      const after = await creditBalanceUsd(env, fetcher);
      const delta = Math.round((balanceBefore - after) * 1_000_000) / 1_000_000;
      if (delta > 0) return { totalUsd: delta, proxyMb: listed?.proxyMb ?? 0, bytes: listed?.bytes ?? 0 };
      if (listed) return listed;
      return { totalUsd: 0, proxyMb: 0, bytes: 0 };
    } catch {
      // The balance call failed. A listed zero was still read. Otherwise estimate.
    }
  }
  if (listed) return listed;
  return { totalUsd: estimatedSessionUsd(elapsedMs), proxyMb: 0, bytes: 0, estimated: true };
}
