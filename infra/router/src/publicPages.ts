/**
 * The apex's public, indexable pages that are not the app: `/sitemap.xml`,
 * the `/shared-ai-memory` page, the `/mcp` page (and `/mcp.md`, the same
 * words as markdown), the guides under `/guides/` (words in `guides.ts`), and
 * the 404 a crawler gets for an address that is neither a page nor an app
 * screen.
 *
 * Served the same to a person and a crawler, from constants, with no
 * upstream.
 *
 * Every claim on the page below is one the guides (`agentDocs.ts`) or the
 * product already make: the endpoint, OAuth sign-in, plain Markdown in
 * storage you own, download as folders, no charge for an account, open
 * sign-up. Do not add a price, a limit, a directory listing or a feature
 * that has not shipped.
 */

import { GUIDE_PAGES, GUIDE_PATHS, guideFor, type GuidePage } from "./guides";
import { faqJsonLd } from "./faq";
import { guideHtml, guidesFrontHtml } from "./guideFront";
import { art, pageHtml } from "./pageShell";
import {
  MCP_PAGE_DESCRIPTION,
  MCP_PAGE_MARKDOWN,
  MCP_PAGE_TITLE,
  SHARED_MEMORY_DESCRIPTION,
  SHARED_MEMORY_FAQ,
  SHARED_MEMORY_TITLE,
} from "./pageWords";
import { escapeHtml } from "./preview/meta";

export * from "./pageWords";

export const ORIGIN = "https://context.lc";

export type PublicPageName = "sitemap" | "shared-ai-memory" | "mcp" | "mcp-md" | "guides" | { guide: GuidePage; markdown: boolean };

export const SITEMAP_PATH = "/sitemap.xml";
export const SHARED_MEMORY_PATH = "/shared-ai-memory";
/** Where a person or an agent learns the endpoint. Bare `/connect` moves here (`route.ts`). */
export const MCP_PAGE_PATH = "/mcp";
export const MCP_MARKDOWN_PATH = "/mcp.md";
/** The list of search guides. */
export const GUIDES_PATH = "/guides";

/**
 * Every address in the sitemap: indexable, self-canonical, and served by
 * this Worker without sign-in. A path belongs here only if a crawler that
 * fetches it gets a 200 page that is not `noindex`.
 */
export const SITEMAP_PATHS: readonly string[] = [
  "/",
  "/claude",
  "/claude.md",
  "/agents",
  "/agents.md",
  "/grokbot",
  "/grokbot.md",
  "/llms.txt",
  "/llms-full.txt",
  SHARED_MEMORY_PATH,
  MCP_PAGE_PATH,
  MCP_MARKDOWN_PATH,
  GUIDES_PATH,
  ...GUIDE_PATHS,
];

/** The page a path asks for, or null. Trailing slash folds; query is ignored. */
export function publicPageFor(pathname: string): PublicPageName | null {
  if (pathname === SITEMAP_PATH) return "sitemap";
  if (pathname === MCP_MARKDOWN_PATH) return "mcp-md";
  const guide = guideFor(pathname);
  if (guide !== null) return guide;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (path === GUIDES_PATH) return "guides";
  return path === SHARED_MEMORY_PATH ? "shared-ai-memory" : path === MCP_PAGE_PATH ? "mcp" : null;
}

export const SITEMAP_XML =
  `<?xml version="1.0" encoding="UTF-8"?>\n` +
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  SITEMAP_PATHS.map((path) => `  <url><loc>${ORIGIN}${path}</loc></url>\n`).join("") +
  `</urlset>\n`;

/** JSON for a `<script type="application/ld+json">` block: `<` cannot close it. */
export function jsonLdScript(value: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(value).replace(/</g, "\\u003c")}</script>`;
}

const SHARED_MEMORY_URL = `${ORIGIN}${SHARED_MEMORY_PATH}`;

const SHARED_MEMORY_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebPage",
      "@id": `${SHARED_MEMORY_URL}#webpage`,
      url: SHARED_MEMORY_URL,
      isPartOf: { "@id": `${ORIGIN}/#website` },
    },
    faqJsonLd(SHARED_MEMORY_FAQ, `${SHARED_MEMORY_URL}#faq`),
  ],
};

const MCP_PAGE_URL = `${ORIGIN}${MCP_PAGE_PATH}`;

const MCP_PAGE_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebPage",
      "@id": `${MCP_PAGE_URL}#webpage`,
      url: MCP_PAGE_URL,
      isPartOf: { "@id": `${ORIGIN}/#website` },
    },
  ],
};

interface PublicHtmlPage {
  title: string;
  description: string;
  url: string;
  jsonLd: unknown;
  /** The same words as markdown, when the page has them at an address of their own. */
  markdownUrl?: string;
}

/** A public page's `<head>`: how search engines and link cards name it, and its structured data. */
function publicHead(page: PublicHtmlPage): string {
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

/** `/shared-ai-memory`: the markdown above, with the FAQ data beside it. */
export function renderSharedMemoryHtml(): string {
  return guideHtml(SHARED_MEMORY_PATH, publicHead({
    title: SHARED_MEMORY_TITLE,
    description: SHARED_MEMORY_DESCRIPTION,
    url: SHARED_MEMORY_URL,
    jsonLd: SHARED_MEMORY_JSON_LD,
  }));
}

/** `/mcp`: the endpoint, the transport and the sign-in, first on the page. */
export function renderMcpPageHtml(): string {
  return guideHtml(MCP_PAGE_PATH, publicHead({
    title: MCP_PAGE_TITLE,
    description: MCP_PAGE_DESCRIPTION,
    url: MCP_PAGE_URL,
    markdownUrl: MCP_MARKDOWN_PATH,
    jsonLd: MCP_PAGE_JSON_LD,
  }));
}

export const GUIDES_TITLE = "Context guides: one set of notes for you, your team and your AI";
export const GUIDES_DESCRIPTION =
  "Guides to Context: connect Claude and other AI tools to one set of shared notes, and stop explaining your project again.";

const GUIDES_URL = `${ORIGIN}${GUIDES_PATH}`;

/** `/guides`: an indexable list of the guides. */
export function renderGuidesIndexHtml(): string {
  return guidesFrontHtml(publicHead({
    title: GUIDES_TITLE,
    description: GUIDES_DESCRIPTION,
    url: GUIDES_URL,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      "@id": `${GUIDES_URL}#webpage`,
      url: GUIDES_URL,
      name: "Context guides",
      isPartOf: { "@id": `${ORIGIN}/#website` },
    },
  }));
}

/** `/guides/<slug>`: the guide's markdown, as an article. */
export function renderGuidePageHtml(guide: GuidePage): string {
  const url = `${ORIGIN}${guide.path}`;
  return guideHtml(guide.path, publicHead({
    title: guide.title,
    description: guide.description,
    url,
    markdownUrl: `${guide.path}.md`,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "TechArticle",
      "@id": `${url}#article`,
      url,
      mainEntityOfPage: url,
      headline: guide.title,
      publisher: { "@type": "Organization", name: "Context.LC", url: ORIGIN },
      isPartOf: { "@id": `${ORIGIN}/#website` },
    },
  }));
}

function cached(body: string | null, type: string, headers: HeadersInit = {}): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": type,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

/** The bytes for one page. GET and HEAD only. */
export function publicPageResponse(page: PublicPageName, method: string): Response {
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const [body, type] =
    typeof page === "object"
      ? page.markdown
        ? [page.guide.markdown, "text/markdown; charset=utf-8"]
        : [renderGuidePageHtml(page.guide), "text/html; charset=utf-8"]
      : page === "sitemap"
        ? [SITEMAP_XML, "application/xml; charset=utf-8"]
        : page === "mcp-md"
          ? [MCP_PAGE_MARKDOWN, "text/markdown; charset=utf-8"]
          : page === "guides"
            ? [renderGuidesIndexHtml(), "text/html; charset=utf-8"]
            : [page === "mcp" ? renderMcpPageHtml() : renderSharedMemoryHtml(), "text/html; charset=utf-8"];
  return cached(method === "HEAD" ? null : body, type);
}

/**
 * A crawler's answer for an address that is no page: a real 404, kept out of
 * search, rather than the sign-in card with the homepage as its canonical
 * (which reads as a soft 404 pointing every such address at `/`). Constant
 * bytes: nothing about the request reaches it.
 */
export const NOT_FOUND_HTML = pageHtml({
  head: `<title>Not found | Context.LC</title>
<meta name="robots" content="noindex">`,
  main: `<main class="wrap lost">${art("tex")}<h1>Nothing here</h1><p>This page doesn’t exist, or is no longer shared.</p><a class="btn" href="/">Go to Context</a></main>`,
});

export function notFoundResponse(): Response {
  return new Response(NOT_FOUND_HTML, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      Vary: "User-Agent",
      "X-Robots-Tag": "noindex",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
