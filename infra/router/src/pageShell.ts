/**
 * The frame every plain public page is drawn in: the homepage's top bar, the
 * page, and the homepage's footer. The look is one stylesheet and one small
 * script, served from the web export (`apps/mobile/public/static/public/`), so
 * a visitor fetches them once for every page.
 *
 * `scripts/build-public-privacy.mjs` draws the legal documents with the same
 * bar and footer, and runs this file with Node, so it imports nothing.
 */

const LOOK = "/static/public";
const LOOK_FILE = /^\/static\/public\/(?:(?:style|narrow|compare)\.css|page\.js|art\/[a-z0-9-]+\.svg)$/;
/** The faces the pages are set in, and the sheets that name them. */
const FACE_FILE = /^\/(?:libron\.css|context-fonts\.css|(?:Libron|InstrumentSans|JetBrainsMono)-[A-Za-z-]+\.woff2)$/;

/** A file these pages load. A crawler that draws the page has to get the file, not a link card. */
export function isPageLookFile(pathname: string): boolean {
  return LOOK_FILE.test(pathname) || FACE_FILE.test(pathname);
}

export const PAGE_STYLES =
  '<link rel="stylesheet" href="/context-fonts.css">\n' +
  '<link rel="stylesheet" href="/libron.css">\n' +
  `<link rel="stylesheet" href="${LOOK}/style.css">\n` +
  `<link rel="stylesheet" href="${LOOK}/narrow.css" media="(max-width: 1100px)">`;

/** The table of a comparison, and its links on `/guides`: only the pages that draw them load it. */
export const COMPARE_STYLES = `<link rel="stylesheet" href="${LOOK}/compare.css">`;

export const PAGE_NAV =
  '<nav class="nav" aria-label="Context"><a class="brand" href="/" aria-label="Context">Context<i aria-hidden="true"></i></a>' +
  '<a href="/?page=pricing">Pricing</a><a href="/login">Sign in</a><a class="mac" href="/download/mac">Download for Mac</a></nav>';

export const PAGE_FOOT =
  '<footer class="foot"><a href="/guides">Guides</a><a href="/?page=devlog">Devlog</a><a href="https://tex.lc">Tex</a>' +
  '<a class="end" href="/legal/privacy/">Privacy</a><a href="/legal/terms/">Terms</a></footer>';

export function artFile(name: string): string {
  return `${LOOK}/art/${name}.svg`;
}

/** One of the pages' drawings, by its file's name. Decorative: the words beside it say the same. */
export function art(name: string): string {
  return `<img alt="" src="${artFile(name)}">`;
}

export interface PageParts {
  /** Everything of this page's own in `<head>`: title, description, canonical, data. */
  head: string;
  /** From `<main>` to `</main>`. */
  main: string;
  /** A stylesheet only this page needs, after the shared ones. */
  styles?: string;
  /** `blue` carries the bar on the page's blue top. */
  tone?: "blue";
}

export function pageHtml({ head, main, styles, tone }: PageParts): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head}
${PAGE_STYLES}${styles ? `\n${styles}` : ""}
<script src="${LOOK}/page.js" defer></script>
</head>
<body${tone === undefined ? "" : ` class="${tone}"`}>
${PAGE_NAV}
${main}
${PAGE_FOOT}
</body>
</html>
`;
}

/** The parts of a page, listed beside it, from its `<h2 id>`s. Two or fewer need no list. */
export function contents(label: string, bodyHtml: string): string {
  const parts = [...bodyHtml.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g)];
  if (parts.length < 3) return '<div class="toc"></div>';
  return (
    `<nav class="toc" aria-label="${label}"><b>${label}</b>` +
    `${parts.map(([, id, words]) => `<a href="#${id}">${words}</a>`).join("")}</nav>`
  );
}
