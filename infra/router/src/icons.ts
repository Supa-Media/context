/**
 * The site's own icons, served from the Worker at the addresses browsers and
 * search engines look for them.
 *
 * Google draws a result's favicon from the homepage it crawled: a
 * `<link rel="icon">` in that page's head, else `/favicon.ico`. Googlebot is a
 * crawler here, so the homepage it reads is `renderPreviewHtml`'s, not the
 * SPA's, and that page linked no icon at all; the listing showed the grey
 * globe Google uses for a site without one, which reads as untrustworthy.
 * The preview head now links these (`preview/meta.ts`), and they are bytes in
 * the bundle for the same reason `/og/card.png` is: the one request a crawler
 * is guaranteed to make must not depend on an upstream that might be
 * mid-deploy, or on a SPA fallback that answers a missing file with HTML.
 *
 * Regenerate from the one favicon vector: `node scripts/render-favicons.mjs`.
 */
import favicon48 from "./favicon-48.png";
import favicon192 from "./favicon-192.png";
import appleTouchIcon from "./apple-touch-icon.png";
import { APEX_ROBOTS_TXT } from "./robotsTxt";

export const ICON_PATHS = {
  ico: "/favicon.ico",
  png48: "/favicon-48.png",
  png192: "/favicon-192.png",
  apple: "/apple-touch-icon.png",
} as const;

export type IconName = keyof typeof ICON_PATHS;

const BY_PATH = new Map<string, IconName>(
  Object.entries(ICON_PATHS).map(([name, path]) => [path, name as IconName]),
);

/** The icon a path names, or null. Exact match only: no query, no variants. */
export function iconFor(pathname: string): IconName | null {
  return BY_PATH.get(pathname) ?? null;
}

/**
 * An ICO holding one PNG image, which every browser since IE11 and every
 * favicon fetcher reads. Built from the 48px PNG rather than shipped as a
 * second binary, so the two can never disagree.
 */
export function icoFromPng(png: ArrayBuffer, size: number): ArrayBuffer {
  const header = new ArrayBuffer(6 + 16);
  const view = new DataView(header);
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type: icon
  view.setUint16(4, 1, true); // one image
  view.setUint8(6, size >= 256 ? 0 : size); // width (0 means 256)
  view.setUint8(7, size >= 256 ? 0 : size); // height
  view.setUint8(8, 0); // no palette
  view.setUint8(9, 0); // reserved
  view.setUint16(10, 1, true); // colour planes
  view.setUint16(12, 32, true); // bits per pixel
  view.setUint32(14, png.byteLength, true); // image size
  view.setUint32(18, 6 + 16, true); // image offset
  const out = new Uint8Array(header.byteLength + png.byteLength);
  out.set(new Uint8Array(header), 0);
  out.set(new Uint8Array(png), header.byteLength);
  return out.buffer;
}

const faviconIco = icoFromPng(favicon48, 48);

const BODIES: Record<IconName, { body: ArrayBuffer; type: string }> = {
  ico: { body: faviconIco, type: "image/x-icon" },
  png48: { body: favicon48, type: "image/png" },
  png192: { body: favicon192, type: "image/png" },
  apple: { body: appleTouchIcon, type: "image/png" },
};

export function iconResponse(name: IconName): Response {
  const { body, type } = BODIES[name];
  return staticAsset(body, type);
}

/** A bundled image. A day, not a year: the paths are not content-hashed. */
export function staticAsset(body: ArrayBuffer, type: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": type,
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export const ROBOTS_PATH = "/robots.txt";

/**
 * The apex's file is Cloudflare's managed AI-crawler list with GPTBot and
 * ClaudeBot allowed (`robotsTxt.ts`): search engines may index everything,
 * the content signal says no training, and every training crawler but those
 * two is disallowed, because Seyi wants those two to crawl. What reaches a
 * crawler is still decided per path (`route.ts`), and private pages are behind
 * sign-in, not behind this file. It is served from the Worker so the answer is
 * rules rather than HTML, which is what both the crawler card and the SPA
 * fallback returned for it.
 *
 * The apex's file ends with the sitemap's address (`publicPages.ts`), so a
 * search engine that reads only robots.txt still finds the public pages.

 */
export const SITEMAP_URL = "https://context.lc/sitemap.xml";
export const ROBOTS_TXT = `${APEX_ROBOTS_TXT}\nSitemap: ${SITEMAP_URL}\n`;

/**
 * Hosts that are copies of the site, not the site: staging, a pull request's
 * preview, and any `*.workers.dev` address. Search engines found
 * staging.context.lc because it served the apex's robots.txt, which allows
 * everything. Named positively, so context.lc, www.context.lc and tex.lc (Tex's
 * own Worker, never this one) can never fall in by a pattern that is too wide.
 */
export function isNonProductionHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host === "staging.context.lc" || host.endsWith(".preview.context.lc") || host.endsWith(".workers.dev");
}

/** A non-production host's whole robots.txt: nothing to crawl. */
export const NOINDEX_ROBOTS_TXT = "User-agent: *\nDisallow: /\n";

/** The header every non-production response carries, the same refusal the share previews give. */
export const NOINDEX_HEADER = "noindex, nofollow, noarchive, nosnippet";

/**
 * A non-production host's answer with `X-Robots-Tag` on it, so a page a
 * crawler reaches by a link (robots.txt only stops crawling) is still kept
 * out of the index. Every other host's answer is returned as it is.
 */
export function withNoindex(response: Response, hostname: string): Response {
  if (!isNonProductionHost(hostname) || response.status === 101) return response;
  const marked = new Response(response.body, response);
  marked.headers.set("X-Robots-Tag", NOINDEX_HEADER);
  return marked;
}

export function robotsResponse(hostname = "context.lc"): Response {
  return new Response(isNonProductionHost(hostname) ? NOINDEX_ROBOTS_TXT : ROBOTS_TXT, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
