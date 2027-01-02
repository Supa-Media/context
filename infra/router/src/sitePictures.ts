/**
 * `/_site/picture/<handle>/<sha256>.<type>?path=<page>`: a published page's
 * pictures, each at an address of its own instead of inside the page's answer.
 *
 * Convex answers a page with its pictures as `data:` URLs, which is also what
 * decides that they are published: only a picture an anonymous visitor's page
 * carries is in that answer. This module moves them out of the answer the
 * browser gets and serves them from the same answer. So the route asks the
 * store for nothing by name: a picture is found by the hash of what the page
 * at `path` carries right now, and anything else is a 404. A picture in a
 * private note, a draft or a members-only page is never in an anonymous
 * answer, so it has no address here, whoever knows its name or its hash.
 *
 * A picture is kept under the name of the page's copy it came from
 * (`sitePages.ts`), and found only through the copy the page has now: a page
 * that loses a picture, by a Publish, a restriction or a deleted file, gets
 * another copy, and the picture stops answering with the old one.
 */

import { cacheOrNull, readSitePage, siteRevision, type SitePageAsk } from "./sitePages";
import type { SiteBinding } from "./site";
import { shortLinkSlugIn } from "./cleanUrls";

export const SITE_PICTURE_PREFIX = "/_site/picture/";

const PICTURE_PATH = /^\/_site\/picture\/([a-z0-9][a-z0-9-]{0,62})\/([0-9a-f]{64})\.(png|jpg|gif|webp)$/;
const PICTURE_DATA = /data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+=*)/g;
/** A smaller picture stays in the page: a request of its own would cost more. */
const MIN_LINKED = 8_192;
/** How long a browser may show its own copy. */
const PICTURE_CACHE_SECONDS = 300;
/** How long the edge keeps one, served only while its page still has it (`pictureKey`). */
const PICTURE_KEPT_SECONDS = 86_400;

export function isSitePictureRequest(url: URL): boolean {
  return url.pathname.startsWith(SITE_PICTURE_PREFIX);
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `encodeURIComponent`, with the characters HTML and CSS quoting care about encoded too. */
function encodePath(path: string): string {
  return encodeURIComponent(path).replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function pictureAddress(ask: SitePageAsk, hash: string, type: string): string {
  return `${SITE_PICTURE_PREFIX}${ask.handle}/${hash}.${type === "jpeg" ? "jpg" : type}?path=${encodePath(ask.routePath)}`;
}

/** The answer's fields that hold pictures: pasted ones, and its design's. Emoji are small and stay. */
function pictureTexts(address: Record<string, unknown>): string[] {
  const images = typeof address.images === "object" && address.images !== null ? Object.values(address.images) : [];
  const design = typeof address.design === "object" && address.design !== null ? (address.design as Record<string, unknown>) : {};
  return [...images, design.frame, design.template, design.css, address.siteIcon].filter((text): text is string => typeof text === "string");
}

type PagePictures = Map<string, { data: string; type: string; base64: string }>;

/** Every picture a page's answer carries, by its hash. */
async function picturesIn(address: Record<string, unknown>): Promise<PagePictures> {
  const found = new Map<string, { type: string; base64: string }>();
  // Give even a small Home Screen icon a URL that iOS can fetch separately.
  const icon = typeof address.favicon === "string" && address.images
    ? (address.images as Record<string, unknown>)[address.favicon] : undefined;
  for (const text of pictureTexts(address)) {
    for (const match of text.matchAll(PICTURE_DATA)) {
      if (match[0] === icon || match[0].length >= MIN_LINKED) found.set(match[0], { type: match[1]!, base64: match[2]! });
    }
  }
  return new Map(
    await Promise.all([...found].map(async ([data, picture]) => [await sha256(data), { data, ...picture }] as const)),
  );
}

/** A page's answer with each picture replaced by its address, and each picture kept there first (`keepPictures`). */
export async function linkPictures(ask: SitePageAsk, text: string, copy: string | null): Promise<string> {
  const cache = cacheOrNull();
  let keeping: Promise<void> | undefined;
  const linked = await linkedAddress(ask, text, (pictures) => {
    if (cache !== null && copy !== null) keeping = keepPictures(cache, copy, pictures);
  });
  await keeping;
  return JSON.stringify(linked);
}

/** The same, as the object it is; `found` is told every picture it carried, by hash. */
export async function linkedAddress(
  ask: SitePageAsk,
  text: string,
  found?: (pictures: PagePictures) => void,
): Promise<Record<string, unknown>> {
  const address = JSON.parse(text) as Record<string, unknown>;
  if (address.kind !== "page") return address;
  const pictures = await picturesIn(address);
  if (pictures.size === 0) return address;
  found?.(pictures);
  const addresses = new Map([...pictures].map(([hash, { data, type }]) => [data, pictureAddress(ask, hash, type)]));
  const link = (value: unknown) =>
    typeof value === "string" ? value.replace(PICTURE_DATA, (data) => addresses.get(data) ?? data) : value;
  const linked: Record<string, unknown> = { ...address, ...(address.siteIcon === undefined ? {} : { siteIcon: link(address.siteIcon) }) };
  if (typeof address.images === "object" && address.images !== null) {
    linked.images = Object.fromEntries(Object.entries(address.images).map(([leaf, value]) => [leaf, link(value)]));
  }
  if (typeof address.design === "object" && address.design !== null) {
    const design = address.design as Record<string, unknown>;
    linked.design = { ...design, frame: link(design.frame), template: link(design.template), css: link(design.css) };
  }
  return linked;
}

function refusal(status: number): Response {
  return new Response(null, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

function pictureKey(copy: string, hash: string): Request {
  return new Request(`https://site-picture.invalid/v2/${copy}/${hash}`);
}

function picture(bytes: ArrayBuffer | ReadableStream | null, type: string): Response {
  return new Response(bytes, {
    headers: {
      "Content-Type": type,
      // As long as a page's own copy may outlive a restriction, and no longer.
      "Cache-Control": `private, max-age=${PICTURE_CACHE_SECONDS}`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
    },
  });
}

function bytesOf(base64: string): ArrayBuffer {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)).buffer;
}

/**
 * Keep a page's pictures at the edge, as their own addresses look for them.
 * Waited for before the page is answered: a browser asks for them all at once,
 * and each one not kept yet reads the page's whole answer, up to 15 MB, into
 * memory again.
 */
export async function keepPictures(cache: Cache, copy: string, pictures: PagePictures): Promise<void> {
  await Promise.all(
    [...pictures].map(async ([hash, { base64, type }]) => {
      if (await cache.match(pictureKey(copy, hash)).catch(() => undefined)) return;
      const kept = new Response(bytesOf(base64), {
        headers: { "Content-Type": `image/${type}`, "Cache-Control": `public, max-age=${PICTURE_KEPT_SECONDS}` },
      });
      await cache.put(pictureKey(copy, hash), kept).catch(() => undefined);
    }),
  );
}

export async function sitePictureResponse(
  request: Request,
  url: URL,
  convexOrigin: string | null,
  ctx: ExecutionContext,
  bound: SiteBinding | null = null,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return refusal(405);
  const named = PICTURE_PATH.exec(url.pathname);
  const routePath = url.searchParams.get("path");
  if (named === null || routePath === null) return refusal(404);
  const [, handle, hash] = named as unknown as [string, string, string];
  // A customer's domain serves its own site's pictures and nobody else's.
  if (bound !== null && bound.handle !== handle) return refusal(404);
  // The page as its document asks for it, so the copy that document was made from answers here too.
  const legacySlug = bound === null ? shortLinkSlugIn(routePath) : routePath === "/" ? bound.homeSlug : null;
  const ask: SitePageAsk = { handle, routePath, legacySlug };
  if (!routePath.startsWith("/") || routePath.length > 1024 || /[\u0000-\u001f\u007f\\]/.test(routePath)) return refusal(404);
  if (convexOrigin === null) return refusal(503);
  const cache = cacheOrNull();
  try {
    const revision = await siteRevision(convexOrigin, handle);
    const page = await readSitePage(ask, convexOrigin, ctx, revision);
    if (page === null) return refusal(503);
    if (cache !== null && page.copy !== null) {
      const hit = await cache.match(pictureKey(page.copy, hash)).catch(() => undefined);
      if (hit) return picture(hit.body, hit.headers.get("Content-Type") ?? "application/octet-stream");
    }
    const address = JSON.parse(await page.read()) as Record<string, unknown>;
    const found = address.kind === "page" ? (await picturesIn(address)).get(hash) : undefined;
    if (found === undefined) return refusal(404);
    if (cache !== null && page.copy !== null) {
      ctx.waitUntil(keepPictures(cache, page.copy, new Map([[hash, found]])));
    }
    return picture(bytesOf(found.base64), `image/${found.type}`);
  } catch {
    return refusal(503);
  }
}
