/**
 * `/_site/file/<handle>/file-<hash>.pdf?path=<page>`: a PDF a published page
 * links (`docs/decisions/websites/page-files.md`).
 *
 * As with a page's pictures (`sitePictures.ts`), the page is what publishes
 * it: the answer an anonymous visitor gets for `path`, at the site's current
 * revision, has to hold this very address, or there is nothing here. The
 * bytes then come from Convex, which asks the page again before it reads the
 * file. What is kept at the edge is kept under the page's own copy, so a page
 * that drops the link, or is taken back, takes the file with it.
 */

import { MAX_PUBLISHED_FILE_BYTES, siteFileAddress } from "@context/shared/src/publishedFiles";
import type { SiteBinding } from "./site";
import { shortLinkSlugIn } from "./cleanUrls";
import { cacheOrNull, readSitePage, siteRevision, type SitePageAsk } from "./sitePages";

const FILE_PATH = /^\/_site\/file\/([a-z0-9][a-z0-9-]{0,62})\/(file-[0-9a-f]{32}\.pdf)$/;
const READ_TIMEOUT_MS = 25_000;
/** How long a browser may show its own copy, as for a picture. */
const FILE_CACHE_SECONDS = 300;
/** How long the edge keeps one, served only while its page still links it. */
const FILE_KEPT_SECONDS = 86_400;

export function isSiteFileRequest(url: URL): boolean {
  return url.pathname.startsWith("/_site/file/");
}

function refusal(status: number): Response {
  return new Response(status === 404 ? "This file isn't here any more, or its page isn't published.\n" : "This file can't be opened just now. Try again in a moment.\n", {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" },
  });
}

function pdf(body: BodyInit | null): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "Cache-Control": `private, max-age=${FILE_CACHE_SECONDS}`,
      // No `sandbox`: a browser's own PDF reader won't open in one. The bytes are checked to be a PDF, `nosniff` keeps
      // them one, and nothing in a PDF runs as this site.
      "Content-Security-Policy": "frame-ancestors 'none'",
      // The app's service worker keeps the last page it opened here to start offline with, unless it says this (`finishedPage.ts`).
      Vary: "*",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
    },
  });
}

const isPdf = (bytes: ArrayBuffer) => new TextDecoder("latin1").decode(bytes.slice(0, 5)) === "%PDF-";

export async function siteFileResponse(
  request: Request,
  url: URL,
  convexOrigin: string | null,
  ctx: ExecutionContext,
  bound: SiteBinding | null = null,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return refusal(405);
  const named = FILE_PATH.exec(url.pathname);
  const routePath = url.searchParams.get("path");
  if (named === null || routePath === null) return refusal(404);
  const [, handle, leaf] = named as unknown as [string, string, string];
  // A customer's domain serves its own site's files and nobody else's.
  if (bound !== null && bound.handle !== handle) return refusal(404);
  if (!routePath.startsWith("/") || routePath.length > 1024 || /[\u0000-\u001f\u007f\\]/.test(routePath)) return refusal(404);
  if (convexOrigin === null) return refusal(503);
  const legacySlug = bound === null ? shortLinkSlugIn(routePath) : routePath === "/" ? bound.homeSlug : null;
  const ask: SitePageAsk = { handle, routePath, legacySlug };
  const cache = cacheOrNull();
  try {
    const page = await readSitePage(ask, convexOrigin, ctx, await siteRevision(convexOrigin, handle));
    if (page === null) return refusal(503);
    const address = JSON.parse(await page.read()) as Record<string, unknown>;
    const links = address.kind === "page" && address.audience === "public" && typeof address.markdown === "string";
    if (!links || !(address.markdown as string).includes(siteFileAddress(handle, leaf, routePath))) return refusal(404);
    const key = page.copy === null ? null : new Request(`https://site-file.invalid/v1/${page.copy}/${leaf}`);
    const hit = key === null ? undefined : await cache?.match(key).catch(() => undefined);
    if (hit) return pdf(hit.body);
    const answer = await fetch(`${convexOrigin}/site/page`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, routePath, ...(legacySlug === null ? {} : { legacySlug }), file: leaf }),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (!answer.ok) return refusal(answer.status === 404 ? 404 : 503);
    const bytes = await answer.arrayBuffer();
    if (bytes.byteLength > MAX_PUBLISHED_FILE_BYTES || !isPdf(bytes)) return refusal(404);
    if (cache !== null && key !== null) {
      const kept = new Response(bytes, { headers: { "Content-Type": "application/pdf", "Cache-Control": `public, max-age=${FILE_KEPT_SECONDS}` } });
      ctx.waitUntil(cache.put(key, kept).catch(() => undefined));
    }
    return pdf(bytes);
  } catch {
    return refusal(503);
  }
}
