/**
 * Serving a customer's domain: find out which workspace it is, then route.
 *
 * The lookup is the control plane's `/domain/resolve`, asked with the hostname
 * this request arrived at and nothing else. Its answer is cached per colo for
 * a minute — a domain being connected or removed takes effect within that —
 * and a failure to ask is a 503 that is never cached, so a control plane
 * mid-deploy cannot make a live site look disconnected for longer than the
 * outage itself.
 *
 * A root domain's `www.` serves nothing of its own: the control plane answers
 * it with the root, and every request is sent there with a permanent redirect,
 * path and query kept.
 *
 * The sites domain (`<handle>.ctxlc.site`) is served here too, by the same
 * question: the control plane answers a workspace's handle for it. The bare
 * domain and its `www.` have no site of their own and go to context.lc.
 */

import type { Env } from "./index";
import type { RouteDecision } from "./route";
import { SITE_MISSING_HTML, isAppFile, siteRoute, websitePath, type SiteBinding } from "./site";
import { withPageAhead } from "./pageAhead";
import { isSiteFileRequest, siteFileResponse } from "./siteFiles";
import { isSitePictureRequest, sitePictureResponse } from "./sitePictures";
import { askPublishedCleanSite } from "./cleanUrls";
import { isSitePageRequest, SITE_REVISION_PATH, sitePageResponse, siteRevisionResponse, wantsCheck, type SitePageAsk } from "./sitePages";
import { finishedPageResponse } from "./finishedPage";
import { countVisit } from "./siteVisits";
import { EMBED_PATH, embedFrameResponse } from "./embedFrame";
import { isPageFrameRequest, pageFrameResponse } from "./pageFrame";

const RESOLVE_TIMEOUT_MS = 1_500;
const BINDING_CACHE_SECONDS = 60;
/** Short, so a browser stops redirecting soon after a domain is removed. */
const WWW_REDIRECT_CACHE_SECONDS = 300;

/**
 * Restated from `@context/shared` (`sitesDomain.ts`), which this Worker does
 * not depend on.
 */
const SITES_DOMAIN = "ctxlc.site";

/** A `www.` host, and the root domain it sends visitors to. */
export interface WwwRedirect {
  redirect: string;
}

type HostAnswer = SiteBinding | WwwRedirect;

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

type Respond = (
  decision: RouteDecision,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
) => Promise<Response>;

/** Every response from a customer's domain says the same thing to a search engine. */
const NO_INDEX = "noindex, nofollow, noarchive, nosnippet";

function readOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function cacheOrNull(): Cache | null {
  try {
    return caches.default;
  } catch {
    return null;
  }
}

/**
 * The binding for a hostname: `SiteBinding`, `null` for "not a live site", or
 * `"unavailable"` when the control plane could not be asked.
 */
async function bindingFor(
  hostname: string,
  env: Env,
  ctx: ExecutionContext,
): Promise<HostAnswer | null | "unavailable"> {
  const origin = readOrigin(env.CONVEX_ORIGIN);
  if (origin === null) return "unavailable";

  const cache = cacheOrNull();
  // Our own key, built from the validated hostname; the request's URL, query
  // and headers never reach it.
  const cacheKey = new Request(`https://context.lc/__site-binding/${encodeURIComponent(hostname)}`);
  try {
    const cached = await cache?.match(cacheKey);
    if (cached) return parseBinding(await cached.json(), hostname);
  } catch {
    // A cache we cannot read is a slower request, not a failed one.
  }

  let body: unknown;
  try {
    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(RESOLVE_TIMEOUT_MS)
        : undefined;
    const response = await fetch(`${origin}/domain/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostname }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) return "unavailable";
    body = await response.json();
  } catch {
    return "unavailable";
  }

  const binding = parseBinding(body, hostname);
  if (cache !== null) {
    const stored = new Response(JSON.stringify(binding ?? { handle: null, homeSlug: null }), {
      headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${BINDING_CACHE_SECONDS}` },
    });
    ctx.waitUntil(cache.put(cacheKey, stored).catch(() => undefined));
  }
  return binding;
}

/**
 * Shape-checked, so an upstream answer never becomes a path unchecked. A
 * redirect is only ever from `www.<root>` to `<root>`: whatever the answer
 * says, this host can send a visitor nowhere else.
 */
export function parseBinding(body: unknown, hostname: string): HostAnswer | null {
  const payload = body as { handle?: unknown; homeSlug?: unknown; redirect?: unknown } | null;
  const redirect = payload?.redirect;
  if (typeof redirect === "string") {
    return HOSTNAME.test(redirect) && hostname === `www.${redirect}` ? { redirect } : null;
  }
  const handle = payload?.handle;
  if (typeof handle !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(handle)) return null;
  const home = payload?.homeSlug;
  const homeSlug =
    typeof home === "string" && /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(home) ? home : null;
  return { handle, homeSlug };
}

function plain(status: number, body: string, contentType: string, cacheControl = "no-store"): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
      "X-Robots-Tag": NO_INDEX,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });
}

/**
 * The request with the visitor's `Cookie` header taken off, which is what every
 * path below is handed.
 *
 * Nothing on a site reads a cookie, and the domain is off the Public Suffix List
 * (`docs/decisions/websites/sites-domain.md`), so a cookie one workspace's site
 * set for `ctxlc.site` is sent by the browser to every other workspace's site;
 * on a custom domain it is whatever else that domain sets, which is the owner's
 * and not ours to carry. So it is dropped here rather than at each upstream:
 * only one path forwards the visitor's headers today (`respond`), and a path
 * added later gets the same answer. `analyticsIngest.ts` and `devSignIn.ts`
 * strip the inbound header for the same reason, and `Set-Cookie` is dropped on
 * the way back below.
 */
function withoutCookie(request: Request): Request {
  if (request.headers.get("Cookie") === null) return request;
  const sealed = new Request(request);
  sealed.headers.delete("Cookie");
  return sealed;
}

/** The page a document request is for, or `null` for anything else (the app's own files, a preview). */
function pageAsk(decision: RouteDecision, url: URL, binding: SiteBinding | null): SitePageAsk | null {
  if (binding === null || decision.kind !== "proxy" || isAppFile(url.pathname)) return null;
  const routePath = websitePath(url.pathname);
  if (routePath === null) return null;
  // The one old short link on a domain is the owner's choice for `/`, as the app asks for it (`SiteRoot.tsx`).
  return { handle: binding.handle, routePath, legacySlug: routePath === "/" ? binding.homeSlug : null };
}

async function finishedSitePage(request: Request, ask: SitePageAsk, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  const convexOrigin = readOrigin(env.CONVEX_ORIGIN);
  if (convexOrigin === null) return null;
  const { page, revision, stands, visit } = await askPublishedCleanSite(ask.handle, ask.routePath, convexOrigin, await wantsCheck(ask));
  if (page !== "published") return null;
  countVisit(env.SITE_VISITS, request, visit, ask.handle, "own");
  return await finishedPageResponse(request, ask, convexOrigin, ctx, { revision, stands }, "own");
}

export async function siteResponse(
  incoming: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext,
  respond: Respond,
): Promise<Response> {
  if (incoming.method !== "GET" && incoming.method !== "HEAD") {
    return plain(405, "Method not allowed\n", "text/plain; charset=utf-8");
  }
  const request = withoutCookie(incoming);
  const hostname = url.hostname.toLowerCase();
  // The page runtime's static files, on any sites-domain label and before any
  // lookup: no workspace is involved (`pageFrame.ts`).
  if (hostname.endsWith(`.${SITES_DOMAIN}`) && hostname !== `www.${SITES_DOMAIN}` && isPageFrameRequest(url)) {
    if (url.pathname === EMBED_PATH) return embedFrameResponse(request, url);
    return await pageFrameResponse(request, url, env);
  }
  if (hostname === SITES_DOMAIN || hostname === `www.${SITES_DOMAIN}`) {
    const response = plain(301, "", "text/plain; charset=utf-8", "public, max-age=3600");
    response.headers.set("Location", "https://context.lc/");
    return response;
  }
  const binding = await bindingFor(hostname, env, ctx);
  if (binding === "unavailable") {
    return plain(503, "This site is temporarily unavailable. Try again in a moment.\n", "text/plain; charset=utf-8");
  }
  if (binding !== null && "redirect" in binding) {
    const response = plain(301, "", "text/plain; charset=utf-8", `public, max-age=${WWW_REDIRECT_CACHE_SECONDS}`);
    response.headers.set("Location", `https://${binding.redirect}${url.pathname}${url.search}`);
    return response;
  }

  if (binding !== null && isSitePageRequest(url)) {
    return await sitePageResponse(request, url, readOrigin(env.CONVEX_ORIGIN), ctx, binding);
  }
  if (binding !== null && isSitePictureRequest(url)) {
    return await sitePictureResponse(request, url, readOrigin(env.CONVEX_ORIGIN), ctx, binding, env.GATEWAY);
  }
  if (binding !== null && isSiteFileRequest(url)) {
    return await siteFileResponse(request, url, readOrigin(env.CONVEX_ORIGIN), ctx, binding);
  }
  if (binding !== null && url.pathname === SITE_REVISION_PATH) {
    return await siteRevisionResponse(request, url, readOrigin(env.CONVEX_ORIGIN), binding);
  }
  const decision = siteRoute(url, request.headers.get("User-Agent"), binding);
  if (decision.kind === "site-missing") {
    return plain(404, SITE_MISSING_HTML, "text/html; charset=utf-8");
  }
  if (decision.kind === "site-robots") {
    return plain(200, "User-agent: *\nDisallow: /\n", "text/plain; charset=utf-8", "public, max-age=3600");
  }

  const ask = pageAsk(decision, url, binding);
  const finished = ask === null ? null : await finishedSitePage(request, ask, env, ctx);
  const app = finished ?? (await respond(decision, request, env, ctx));
  const response = finished !== null || ask === null ? app : withPageAhead(app, ask);
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", NO_INDEX);
  // A site holds no session, and ctxlc.site is off the Public Suffix List: a cookie the
  // app's upstream set here would reach every other workspace's site. Never pass one on.
  headers.delete("Set-Cookie");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
