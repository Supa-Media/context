/**
 * `/_site/page`: a website's page as an anonymous visitor sees it, kept at the
 * edge for as long as the site's revision holds still.
 *
 * Edits under `website/` wait for Publish (`docs/decisions/websites.md`), so
 * between two Publishes a page's answer changes only when a restriction lands,
 * and that moves the revision too. Each visit asks Convex's `/site/revision`
 * (one database read) and serves the copy kept under it; only a miss asks
 * `/site/page`, which is the one request that reads the customer's bucket. So
 * a page is read once per Publish per colo, not once per visit.
 *
 * A copy is also dropped after `PAGE_CACHE_SECONDS`, whatever the revision
 * says. That bounds the one case a revision cannot see coming: a restriction
 * written straight to the bucket, outside Context, before the next sweep
 * notices it. Convex says which answers may be kept at all (never
 * "unavailable", which is also what a bucket outage looks like).
 *
 * Signed-in visitors never come here: a members-only page is not the same
 * page for everybody, so the app asks Convex directly for them. This copy is
 * handed to anyone, so it is only ever what anyone may see; Convex answers
 * `/site/page` as nobody, whatever arrives with the request, and nothing from
 * the browser but the address reaches it.
 *
 * On a customer's domain the handle is the domain's binding and never read
 * from the request, exactly as for every other path there (`site.ts`).
 */

import type { SiteBinding } from "./site";
import { linkPictures } from "./sitePictures";

export const SITE_PAGE_PATH = "/_site/page";

const REVISION_TIMEOUT_MS = 1_500;
const PAGE_TIMEOUT_MS = 10_000;
/** See above: the bound on a restriction nobody told Context about. */
const PAGE_CACHE_SECONDS = 300;
/**
 * How long a copy stays as the fallback for an answer Convex calls
 * incomplete (`stale`): part of the page could not be read, which is not the
 * site changing. Only ever served for the same revision it was made under,
 * so it never outlives a Publish or a restriction made through Context.
 */
const STALE_CACHE_SECONDS = 86_400;
/**
 * A page's words plus the pictures it carries: Convex caps those at 4 MB of
 * bytes (`lib/websites/images.ts`), which is under 5.6 MB as base64.
 */
const MAX_ANSWER = 8_000_000;

const HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const CONTROL = /[\u0000-\u001f\u007f\\]/;
const KINDS = new Set(["page", "authentication_required", "unavailable", "legacy_short_link"]);

export interface SitePageAsk {
  handle: string;
  routePath: string;
  legacySlug: string | null;
}

export function isSitePageRequest(url: URL): boolean {
  return url.pathname === SITE_PAGE_PATH;
}

/**
 * The address asked for, or `null`. On a platform host the handle is a query
 * parameter; on a customer's domain it is the binding's, and the only legacy
 * slug is the one the owner chose for `/`.
 */
export function sitePageAsk(url: URL, bound: SiteBinding | null): SitePageAsk | null {
  const routePath = url.searchParams.get("path");
  if (routePath === null || !routePath.startsWith("/") || routePath.length > 1024 || CONTROL.test(routePath)) {
    return null;
  }
  if (bound !== null) {
    return { handle: bound.handle, routePath, legacySlug: routePath === "/" ? bound.homeSlug : null };
  }
  const handle = url.searchParams.get("handle");
  if (handle === null || !HANDLE.test(handle)) return null;
  const legacy = url.searchParams.get("legacy");
  if (legacy !== null && !SLUG.test(legacy)) return null;
  return { handle, routePath, legacySlug: legacy };
}

export function cacheOrNull(): Cache | null {
  try {
    return caches.default;
  } catch {
    return null;
  }
}

async function postJson(url: string, body: unknown, limitMs: number): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json();
}

/**
 * The answer's shape, in the key: a copy kept before pages carried their
 * pictures, design or page icons, is not served in place of
 * one that does.
 */
const PAGE_FORMAT = "v4";

/** Our own key, built from checked parts; the request's URL never reaches it. */
export function pageKey(ask: SitePageAsk, revision: string, kind: "fresh" | "stale" = "fresh"): Request {
  const legacy = ask.legacySlug === null ? "" : `?legacy=${ask.legacySlug}`;
  const format = kind === "fresh" ? PAGE_FORMAT : `${PAGE_FORMAT}-stale`;
  return new Request(
    `https://site-page.invalid/${format}/${ask.handle}/${encodeURIComponent(revision)}/${encodeURIComponent(ask.routePath)}${legacy}`,
  );
}

/** Convex's answer, or `null` when it is not one. The address is passed on as it came. */
export function parseSitePage(
  value: unknown,
): { revision: string | null; cacheable: boolean; stale: boolean; address: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  const revision = body.revision;
  if (revision !== null && (typeof revision !== "string" || revision.length > 200)) return null;
  const address = body.address as Record<string, unknown> | null;
  if (typeof address !== "object" || address === null || !KINDS.has(address.kind as string)) return null;
  const text = JSON.stringify(address);
  if (text.length > MAX_ANSWER) return null;
  return {
    revision,
    cacheable: body.cacheable === true && revision !== null,
    // Never both: an answer that may be kept is the copy, not a reason to want one.
    stale: body.stale === true && body.cacheable !== true && revision !== null,
    address: text,
  };
}

/**
 * The site's revision, read before the page it is sent with; empty for no
 * site. The answer may be asked for ahead of the app (`pageAhead.ts`), so the
 * app compares this with the revision it watches and asks again if they
 * differ. Read in the app by `edgeAddress.ts`.
 */
export const SITE_REVISION_HEADER = "Site-Revision";

function answer(status: number, body: string, revision?: string | null): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // The app asks again when the revision moves; a browser's own copy
      // would outlive a restriction.
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
      "X-Content-Type-Options": "nosniff",
      ...(revision === undefined ? {} : { [SITE_REVISION_HEADER]: encodeURIComponent(revision ?? "") }),
    },
  });
}

/** The site's revision, or `null` for no such site. Throws when Convex does not answer. */
export async function siteRevision(convexOrigin: string, handle: string): Promise<string | null> {
  const asked = await postJson(`${convexOrigin}/site/revision`, { handle }, REVISION_TIMEOUT_MS);
  const revision = (asked as { revision?: unknown } | null)?.revision;
  return typeof revision === "string" && revision.length <= 200 ? revision : null;
}

/**
 * The page's answer as JSON text, from the kept copy when there is one, and
 * the revision it is kept under (`null` for an answer that is not kept).
 * `null` when Convex's answer is not one; throws when it does not answer.
 */
export async function readSitePage(
  ask: SitePageAsk,
  convexOrigin: string,
  ctx: ExecutionContext,
  revision: string | null,
): Promise<{ text: string; keptUnder: string | null } | null> {
  const cache = cacheOrNull();
  if (revision !== null) {
    const hit = await cache?.match(pageKey(ask, revision)).catch(() => undefined);
    if (hit) return { text: await hit.text(), keptUnder: revision };
  }
  const page = parseSitePage(
    await postJson(
      `${convexOrigin}/site/page`,
      {
        handle: ask.handle,
        routePath: ask.routePath,
        ...(ask.legacySlug === null ? {} : { legacySlug: ask.legacySlug }),
      },
      PAGE_TIMEOUT_MS,
    ),
  );
  if (page === null) return null;
  if (cache !== null && page.cacheable && page.revision !== null) {
    const kept = (seconds: number) =>
      new Response(page.address, {
        headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${seconds}` },
      });
    ctx.waitUntil(cache.put(pageKey(ask, page.revision), kept(PAGE_CACHE_SECONDS)).catch(() => undefined));
    ctx.waitUntil(cache.put(pageKey(ask, page.revision, "stale"), kept(STALE_CACHE_SECONDS)).catch(() => undefined));
    return { text: page.address, keptUnder: page.revision };
  }
  // Part of the page could not be read just now (its look, or the note):
  // the copy kept for this same revision is the site, this answer is not.
  if (cache !== null && page.stale && page.revision !== null) {
    const fallback = await cache.match(pageKey(ask, page.revision, "stale")).catch(() => undefined);
    if (fallback) return { text: await fallback.text(), keptUnder: null };
  }
  return { text: page.address, keptUnder: null };
}

/**
 * The page's answer as JSON. Any failure is a 503 with nothing in it, and the
 * app asks Convex itself.
 *
 * An app that says `pictures=linked` gets a kept page with its pictures at
 * their own addresses (`sitePictures.ts`). One that does not (an older
 * bundle) and an answer that is not kept carry them inline, as before.
 */
export async function sitePageResponse(
  request: Request,
  url: URL,
  convexOrigin: string | null,
  ctx: ExecutionContext,
  bound: SiteBinding | null = null,
): Promise<Response> {
  if (request.method !== "GET") return answer(405, "{}");
  const ask = sitePageAsk(url, bound);
  if (ask === null) return answer(400, "{}");
  if (convexOrigin === null) return answer(503, "{}");
  try {
    const revision = await siteRevision(convexOrigin, ask.handle);
    const page = await readSitePage(ask, convexOrigin, ctx, revision);
    if (page === null) return answer(503, "{}");
    const linked = url.searchParams.get("pictures") === "linked" && page.keptUnder !== null;
    return answer(200, linked ? await linkPictures(ask, page.text) : page.text, revision);
  } catch {
    return answer(503, "{}");
  }
}
