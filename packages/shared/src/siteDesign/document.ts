/**
 * The parts of a site page's document that do not depend on who serves it:
 * the drawn page, its styles and what its policy allows. The router's finished
 * page (`infra/router/src/finishedPage.ts`) and the picture of a page that is
 * saved but not published (`draftDocumentHtml`) are both made of these, so a
 * picture of a draft is a picture of what Publish would serve.
 */

import { emojiPictures } from "../notePage/emojiPictures";
import { publishedImages } from "../notePage/publishedImages";
import type { ResolvedWebsitePage } from "../websiteContract";
import { SITE_BASE_CSS } from "./baseCss";
import { googleFontsUrl } from "./css";
import { DEFAULT_LOOK_CSS, defaultPageHtml } from "./defaultPage";
import { escapeHtml } from "./entities";
import { designedPageHtml } from "./pageHtml";
import { SITE_SCOPE_CLASS } from "./template";

type Page = Extract<ResolvedWebsitePage, { kind: "page" }>;

/** The app's own faces, which a site's CSS may name because the app has always had them loaded. */
const APP_FACES: ReadonlyArray<[RegExp, string]> = [
  [/Instrument Sans|JetBrains Mono/i, "/context-fonts.css"],
  [/Libron/i, "/libron.css"],
  [/Instrument Serif/i, "/context-site-serif.css"],
];

/** The ground the app's document has, for a design that paints none of its own (`apps/mobile/public/index.html`). */
export const SITE_GROUND_CSS =
  "html,body{margin:0;background:#FFFDF9;color-scheme:light}body{-webkit-font-smoothing:antialiased}" +
  "::selection{background:rgba(42,69,207,.20);color:#1A1714}" +
  "@media (prefers-color-scheme:dark){html,body{background:#100F0E;color-scheme:dark}::selection{background:rgba(138,155,242,.32);color:#EDE8E0}}";

/** What a site page's document may load. `scripts` is the `script-src` value, or null for a page that runs none. */
export function sitePagePolicy(scripts: string | null): string[] {
  return [
    "default-src 'none'",
    ...(scripts === null ? [] : [`script-src ${scripts}`]),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-src https://page.ctxlc.site/_page/ https://open.spotify.com https://www.instagram.com/p/ https://www.instagram.com/reel/ https://www.instagram.com/tv/",
    "base-uri 'none'",
    "form-action 'none'",
  ];
}

export interface SiteDocumentParts {
  /** The page's body, already sanitized. */
  drawn: string;
  /** Its stylesheet, safe inside a `<style>` element. */
  css: string;
  fonts: string[];
  faces: string[];
  title: string;
}

export function siteDocumentParts(view: Page, handle: string): SiteDocumentParts {
  const design = view.design;
  const pictures = { emoji: emojiPictures(view.emoji), images: publishedImages(view.images) };
  const drawn = design === undefined ? defaultPageHtml(view, handle, pictures) : designedPageHtml(view, design, pictures);
  const css = design === undefined ? DEFAULT_LOOK_CSS : design.base === false ? design.css : `${SITE_BASE_CSS}\n${design.css}`;
  return {
    drawn,
    // `</` cannot stand in a stylesheet's text: the only thing it could do is end this element.
    css: css.replace(/<\//g, "<\\/"),
    fonts: (design?.fonts ?? []).flatMap((raw) => googleFontsUrl(raw) ?? []),
    faces: APP_FACES.filter(([named]) => named.test(css) || named.test(drawn)).map(([, href]) => href),
    title: view.routePath === "/" ? view.siteName : `${view.title} \u00b7 ${view.siteName}`,
  };
}

/**
 * What the app's code hides for a visitor whose address asks for nothing (`data-context-if`, site/website/siteParams.ts):
 * a part shown only when a word is in the address. One shown when a word is missing (`!name`) stays.
 */
const UNASKED_CSS = '[data-context-if]:not([data-context-if*="!"]){display:none!important}';

/**
 * A page as one document with no script, for the browser that photographs it
 * before it is published. It is never served at an address: the gateway hands
 * it to the browser, which draws it where the page would be.
 */
export function draftDocumentHtml(view: Page, handle: string): string {
  const { drawn, css, fonts, faces, title } = siteDocumentParts(view, handle);
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(sitePagePolicy(null).join("; "))}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    ...[...faces, ...fonts].map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
    `<style>${SITE_GROUND_CSS}</style><style>${css}</style><style>${UNASKED_CSS}</style></head><body>`,
    view.design === undefined ? drawn : `<div class="${SITE_SCOPE_CLASS}">${drawn}</div>`,
    "</body></html>",
  ].join("");
}
