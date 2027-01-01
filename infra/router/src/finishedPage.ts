/**
 * A published page as finished HTML, sent as the document itself.
 *
 * A site's document used to be the app: about 2 MB of code that had to load
 * and run before it asked for the page's words, so a visitor read nothing for
 * seconds. A page that anyone may open needs none of it. Its answer already
 * holds everything it is drawn from, so it is drawn here and kept beside the
 * answer: with the function the app draws it with for a site with its own
 * design (`packages/shared/src/siteDesign/pageHtml.ts`), and as the app draws
 * it for one with the default look (`siteDesign/defaultPage.ts`).
 *
 * Nothing here decides who may read what. The words come from `readSitePage`:
 * asked of the site's revision on every visit, checked against the live note,
 * and only ever what an anonymous visitor may see. HTML is kept under the name
 * of the copy it was made from, so it is never served without that copy, and
 * is left behind when the copy is made again.
 *
 * What still opens in the app (`null` here): members-only pages, which need a
 * sign-in; on context.lc, a site with any members-only part, since a signed-in
 * member may be shown more; pages with a Context form or parts chosen by the
 * address (`siteForms.ts`, `siteParams.ts`); old short links; and any
 * answer that may not be kept, or did not come in time.
 *
 * The page runs one small script of ours, allowed by its hash. It asks for the
 * site's revision while the page is on screen and loads the page again when it
 * moved, so a page taken back leaves an open tab too, and it has the pages
 * this one links to made ready. On context.lc a second notes where the visitor
 * first came from. Nothing a site writes can run.
 */

import { cleanSitePath } from "@context/shared/src/cleanUrls.cjs";
import { emojiPictures } from "@context/shared/src/notePage/emojiPictures";
import { publishedImages } from "@context/shared/src/notePage/publishedImages";
import { SITE_BASE_CSS } from "@context/shared/src/siteDesign/baseCss";
import { googleFontsUrl } from "@context/shared/src/siteDesign/css";
import { DEFAULT_LOOK_CSS, DEFAULT_LOOK_SCRIPT, defaultPageHtml } from "@context/shared/src/siteDesign/defaultPage";
import { decodeEntities, escapeHtml } from "@context/shared/src/siteDesign/entities";
import { SITE_FORM_ATTRIBUTE } from "@context/shared/src/siteDesign/html";
import { designedPageHtml, sitePathOf } from "@context/shared/src/siteDesign/pageHtml";
import { emojiFaviconHref, pageFavicon, pageIcon } from "@context/shared/src/siteDesign/pageIcons";
import { SITE_SCOPE_CLASS } from "@context/shared/src/siteDesign/template";
import type { ResolvedWebsitePage } from "@context/shared/src/websiteContract";
import { FIRST_TOUCH_SCRIPT } from "./publicFirstTouch";
import { cacheOrNull, readSitePage, SITE_REVISION_HEADER, SITE_REVISION_PATH, type SitePageAsk } from "./sitePages";
import { keepPictures, linkedAddress } from "./sitePictures";

type Page = Extract<ResolvedWebsitePage, { kind: "page" }>;

/** Longer than this and the visitor gets the app, which asks for the page itself; the page is still kept when it lands. */
const FINISH_LIMIT_MS = 6_000;
const HTML_KEPT_SECONDS = 86_400;
/** Part of the key: raise it when the document below changes, or a page drawn before a deploy stays as it was. */
const HTML_FORMAT = "v4";
/** Parts of a page the app's code works: a form that sends, and what the address's query picks. */
const NEEDS_APP = [SITE_FORM_ATTRIBUTE, "data-context-if", "data-context-param"].map((name) => new RegExp(`<[^>]*\\s${name}=`));
/** The app's own faces, which a site's CSS may name because the app has always had them loaded. */
const APP_FACES: ReadonlyArray<[RegExp, string]> = [
  [/Instrument Sans|JetBrains Mono/i, "/context-fonts.css"],
  [/Libron/i, "/libron.css"],
  [/Instrument Serif/i, "/context-site-serif.css"],
];

/** Where the page is served: under a handle on context.lc, or at the root of the site's own host. */
export type SiteHost = "platform" | "own";

/**
 * The page's one script. Written small and plain, since it is sent as it is
 * and allowed by its hash; `finishedPage.test.ts` runs it.
 */
export const PAGE_SCRIPT = `(function(){
var m=document.querySelector('meta[name="site-revision"]'),w=window,busy=false;
if(!m)return;
function moved(){
if(busy||document.visibilityState!=="visible")return;
busy=true;
fetch("${SITE_REVISION_PATH}?handle="+encodeURIComponent(m.getAttribute("data-handle")),{cache:"no-store"})
.then(function(a){return a.ok?a.json():null})
.then(function(a){if(a&&a.revision!==m.content)location.reload()})
.catch(function(){}).then(function(){busy=false});
}
setInterval(moved,30000);
document.addEventListener("visibilitychange",moved);
w.addEventListener("pageshow",function(e){if(e.persisted)moved()});
w.addEventListener("load",function(){
var next=[],here=location.pathname;
document.querySelectorAll("a[data-ctx-path]").forEach(function(a){
var p=a.pathname;
if(p!==here&&next.indexOf(p)<0&&next.length<24)next.push(p);
});
(function step(){
var p=next.shift(),k;
if(!p)return;
try{k="site-ready:"+m.content+p;if(sessionStorage.getItem(k))return step();sessionStorage.setItem(k,"1")}catch(e){}
fetch(p,{method:"HEAD",cache:"no-store"}).catch(function(){}).then(step);
})();
});
})();`;

/** Light or Dark, where the person chose one: the app's own script, for the look that follows it (`apps/mobile/public/index.html`). */
export const APPEARANCE_SCRIPT = `try{var c=JSON.parse(localStorage.getItem("context.appearance.v1")||"null");c=c&&c.appearance;if(c==="light"||c==="dark")document.documentElement.setAttribute("data-appearance",c)}catch(e){}`;

let scriptHashes: Promise<string[]> | null = null;
function scriptSources(): Promise<string[]> {
  scriptHashes ??= Promise.all(
    [PAGE_SCRIPT, FIRST_TOUCH_SCRIPT, APPEARANCE_SCRIPT, DEFAULT_LOOK_SCRIPT].map(async (script) => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
      return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
    }),
  );
  return scriptHashes;
}

/** The address a page of this site has on this host. */
function hrefOn(host: SiteHost, handle: string): (path: string) => string {
  return (path) => {
    const [route, ...rest] = path.split("#");
    const hash = rest.length === 0 ? "" : `#${rest.join("#")}`;
    const at = host === "platform" ? (cleanSitePath(handle, route) ?? `/${handle}`) : route!;
    return `${encodeURI(at)}${hash}`;
  };
}

/** The page's own links at the addresses they have here, as `DesignedSite.web.tsx` writes them in the app. */
function withSiteLinks(html: string, routePath: string, hrefFor: (path: string) => string): string {
  return html.replace(/<a\s[^>]*>/g, (tag) =>
    tag.replace(/\shref="([^"]*)"/, (whole, raw: string) => {
      const path = sitePathOf(decodeEntities(raw), routePath);
      if (path === null || path === "/s" || path.startsWith("/s/")) return whole;
      return ` data-ctx-path="${escapeHtml(path)}" href="${escapeHtml(hrefFor(path))}"`;
    }),
  );
}

function icons(view: Page, handle: string, host: SiteHost): string {
  const own = pageFavicon(view);
  const workspace = typeof view.siteIcon === "string" ? view.siteIcon : null;
  const picture = workspace === null ? null : (publishedImages({ "icon.png": workspace })["icon.png"] ?? null);
  const emoji = workspace !== null && picture === null && workspace.length <= 32 ? emojiFaviconHref(workspace) : null;
  const tab = own ?? picture ?? emoji ?? "/favicon.ico";
  const touch = own ?? pageIcon(view, handle, host === "own");
  return (
    `<link rel="icon" href="${escapeHtml(tab)}">` +
    (touch === null ? "" : `<link rel="apple-touch-icon" href="${escapeHtml(touch)}">`)
  );
}

/** The page as one document, or `null` when it is one the app has to draw. */
export function finishedHtml(view: Page, ask: SitePageAsk, revision: string, host: SiteHost): string | null {
  const design = view.design;
  if (view.audience !== "public") return null;
  const pictures = { emoji: emojiPictures(view.emoji), images: publishedImages(view.images) };
  const drawn = design === undefined ? defaultPageHtml(view, ask.handle, pictures) : designedPageHtml(view, design, pictures);
  if (design !== undefined && NEEDS_APP.some((attribute) => attribute.test(drawn))) return null;
  const css = design === undefined ? DEFAULT_LOOK_CSS : design.base === false ? design.css : `${SITE_BASE_CSS}\n${design.css}`;
  const fonts = (design?.fonts ?? []).flatMap((raw) => googleFontsUrl(raw) ?? []);
  const faces = APP_FACES.filter(([named]) => named.test(css) || named.test(drawn)).map(([, href]) => href);
  const title = view.routePath === "/" ? view.siteName : `${view.title} \u00b7 ${view.siteName}`;
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    view.description ? `<meta name="description" content="${escapeHtml(view.description)}">` : "",
    `<meta name="site-revision" content="${escapeHtml(revision)}" data-handle="${escapeHtml(ask.handle)}">`,
    icons(view, ask.handle, host),
    fonts.length === 0 ? "" : '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    ...[...faces, ...fonts].map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
    // The ground the app's document has, for a design that paints none of its own (`apps/mobile/public/index.html`).
    "<style>html,body{margin:0;background:#FFFDF9;color-scheme:light}body{-webkit-font-smoothing:antialiased}",
    "::selection{background:rgba(42,69,207,.20);color:#1A1714}",
    "@media (prefers-color-scheme:dark){html,body{background:#100F0E;color-scheme:dark}::selection{background:rgba(138,155,242,.32);color:#EDE8E0}}</style>",
    // `</` cannot stand in a stylesheet's text: the only thing it could do is end this element.
    `<style>${css.replace(/<\//g, "<\\/")}</style>`,
    design === undefined ? '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#100F0E"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#FFFDF9">' : "",
    design === undefined && host === "platform" ? `<script data-cfasync="false">${APPEARANCE_SCRIPT}</script>` : "",
    // Where somebody who signs up later first came from, as every page of ours on this host notes it (`publicFirstTouch.ts`).
    host === "platform" ? `<script data-cfasync="false">${FIRST_TOUCH_SCRIPT}</script>` : "",
    // `email_off`: Cloudflare would otherwise swap each email address for a script this page does not allow.
    `</head><body><!--email_off-->${design === undefined ? "" : `<div class="${SITE_SCOPE_CLASS}">`}`,
    withSiteLinks(drawn, view.routePath, hrefOn(host, ask.handle)),
    design === undefined ? `<!--/email_off--><script data-cfasync="false">${DEFAULT_LOOK_SCRIPT}</script>` : "</div><!--/email_off-->",
    `<script data-cfasync="false">${PAGE_SCRIPT}</script></body></html>`,
  ].join("");
}

async function documentOf(html: string, revision: string, host: SiteHost, head: boolean): Promise<Response> {
  const policy = [
    "default-src 'none'",
    `script-src ${(await scriptSources()).join(" ")}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-src https://page.ctxlc.site/_page/ https://open.spotify.com https://www.instagram.com/p/ https://www.instagram.com/reel/ https://www.instagram.com/tv/",
    "base-uri 'none'",
    "form-action 'none'",
    ...(host === "platform" ? ["frame-ancestors 'self'"] : []),
  ].join("; ");
  return new Response(head ? null : html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // A browser's own copy would outlive a restriction.
      "Cache-Control": "no-store",
      // The app's service worker holds one document, the app, to start offline with (`sw.js`). A cache may not hold
      // a response with this, so a page is never kept in the app's place, by a worker of any age.
      Vary: "*",
      "Content-Security-Policy": policy,
      // The same again: the app's own would be added in its place and report every one of these pages (`securityHeaders.ts`).
      "Content-Security-Policy-Report-Only": policy,
      "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      [SITE_REVISION_HEADER]: encodeURIComponent(revision),
    },
  });
}

/** The document for this address, or `null` to serve the app. Never throws. */
export async function finishedPageResponse(
  request: Request,
  ask: SitePageAsk,
  convexOrigin: string | null,
  ctx: ExecutionContext,
  { revision, stands }: { revision: string | null; stands: boolean },
  host: SiteHost,
): Promise<Response | null> {
  if (convexOrigin === null || revision === null || !revision.endsWith(":scanned")) return null;
  const finishing = finish(ask, convexOrigin, ctx, revision, stands, host).catch(() => null);
  ctx.waitUntil(finishing);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), FINISH_LIMIT_MS);
  });
  const done = await Promise.race([finishing, late]);
  clearTimeout(timer);
  return done === null ? null : await documentOf(done.html, done.revision, host, request.method === "HEAD");
}

const keptText = (text: string) => new Response(text, { headers: { "Cache-Control": `public, max-age=${HTML_KEPT_SECONDS}` } });

async function finish(
  ask: SitePageAsk,
  convexOrigin: string,
  ctx: ExecutionContext,
  revision: string,
  stands: boolean,
  host: SiteHost,
): Promise<{ html: string; revision: string } | null> {
  const cache = cacheOrNull();
  const site = `${host}/${ask.handle}`;
  // A page the app draws is known as one for the rest of this revision, so its later visits wait for nothing here.
  const appDraws = (under: string) =>
    new Request(`https://site-html.invalid/${HTML_FORMAT}-app/${site}/${encodeURIComponent(under)}/${encodeURIComponent(ask.routePath)}`);
  const known = await cache?.match(appDraws(revision)).catch(() => undefined);
  if (known) return null;
  const leaveToApp = (under: string) => {
    if (cache !== null) ctx.waitUntil(cache.put(appDraws(under), keptText("1")).catch(() => undefined));
    return null;
  };
  const page = await readSitePage(ask, convexOrigin, ctx, revision, stands);
  if (page === null || page.kind !== "page" || page.keptUnder === null) return null;
  const { keptUnder } = page;
  if (host === "platform" && page.memberParts) return leaveToApp(keptUnder);
  const key = page.copy === null ? null : new Request(`https://site-html.invalid/${HTML_FORMAT}/${host}/${page.copy}`);
  const hit = key === null ? undefined : await cache?.match(key).catch(() => undefined);
  if (hit) return { html: await hit.text(), revision: keptUnder };
  const view = await linkedAddress(ask, await page.read(), (pictures) => {
    if (cache !== null && page.copy !== null) ctx.waitUntil(keepPictures(cache, page.copy, pictures));
  });
  const html = finishedHtml(view as unknown as Page, ask, keptUnder, host);
  if (html === null) return leaveToApp(keptUnder);
  if (cache !== null && key !== null) ctx.waitUntil(cache.put(key, keptText(html)).catch(() => undefined));
  return { html, revision: keptUnder };
}
