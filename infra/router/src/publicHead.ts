/**
 * The `<head>` of a plain public page. Its own module so the setup guides
 * (`agentDocs.ts`) and the guides (`publicPages.ts`) are named to search
 * engines and link cards the same way.
 */

import { escapeHtml } from "./preview/meta";

export const ORIGIN = "https://context.lc";

/** JSON for a `<script type="application/ld+json">` block: `<` cannot close it. */
export function jsonLdScript(value: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(value).replace(/</g, "\\u003c")}</script>`;
}

export interface PublicHtmlPage {
  title: string;
  description: string;
  url: string;
  jsonLd: unknown;
  /** The same words as markdown, when the page has them at an address of their own. */
  markdownUrl?: string;
}

/** A public page's `<head>`: how search engines and link cards name it, and its structured data. */
export function publicHead(page: PublicHtmlPage): string {
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  return `<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${page.url}">
${page.markdownUrl === undefined ? "" : `<link rel="alternate" type="text/markdown" href="${page.markdownUrl}">\n`}<link rel="icon" href="${ORIGIN}/favicon.ico" sizes="48x48">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Context.LC">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${page.url}">
<meta property="og:image" content="${ORIGIN}/og/card.png">
<meta name="twitter:card" content="summary_large_image">
${jsonLdScript(page.jsonLd)}`;
}
