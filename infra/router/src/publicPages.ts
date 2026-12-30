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
import { GUIDE_QUESTIONS, guideHtml, guidesFrontHtml } from "./guideFront";
import { art, pageHtml } from "./pageShell";
import {
  MCP_PAGE_DESCRIPTION,
  MCP_PAGE_MARKDOWN,
  MCP_PAGE_TITLE,
  SHARED_MEMORY_DESCRIPTION,
  SHARED_MEMORY_H1,
  SHARED_MEMORY_MARKDOWN,
  SHARED_MEMORY_TITLE,
} from "./pageWords";
import { breadcrumbJsonLd, graph, howToJsonLd, ORGANIZATION, ORGANIZATION_ID, pageFaqJsonLd, stepsOf, type JsonLd } from "./structuredData";
import { ORIGIN, publicHead } from "./publicHead";

export * from "./pageWords";

export { ORIGIN };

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

const SHARED_MEMORY_URL = `${ORIGIN}${SHARED_MEMORY_PATH}`;

const MCP_PAGE_URL = `${ORIGIN}${MCP_PAGE_PATH}`;

const PART_OF_SITE = { "@id": `${ORIGIN}/#website` };

function webPage(type: "WebPage" | "CollectionPage", url: string, name: string, description: string): JsonLd {
  return { "@type": type, "@id": `${url}#webpage`, url, name, description, isPartOf: PART_OF_SITE };
}

/** Where a page sits: under Guides, which also lists the comparisons, or straight under the homepage. */
function guideTrail(name: string, path: string): JsonLd {
  const underGuides = path.startsWith(`${GUIDES_PATH}/`) || path.startsWith("/compare/") || path === MCP_PAGE_PATH || path === SHARED_MEMORY_PATH;
  return breadcrumbJsonLd(underGuides ? [["Guides", GUIDES_PATH], [name, path]] : [[name, path]]);
}

/** `/shared-ai-memory`: the markdown above, with the FAQ data beside it. */
export function renderSharedMemoryHtml(): string {
  return guideHtml(SHARED_MEMORY_PATH, publicHead({
    title: SHARED_MEMORY_TITLE,
    description: SHARED_MEMORY_DESCRIPTION,
    url: SHARED_MEMORY_URL,
    jsonLd: graph(
      webPage("WebPage", SHARED_MEMORY_URL, SHARED_MEMORY_H1, SHARED_MEMORY_DESCRIPTION),
      guideTrail(SHARED_MEMORY_H1, SHARED_MEMORY_PATH),
      pageFaqJsonLd(SHARED_MEMORY_MARKDOWN, SHARED_MEMORY_PATH),
    ),
  }));
}

/** `/mcp`: the endpoint, the transport and the sign-in, first on the page. */
export function renderMcpPageHtml(): string {
  return guideHtml(MCP_PAGE_PATH, publicHead({
    title: MCP_PAGE_TITLE,
    description: MCP_PAGE_DESCRIPTION,
    url: MCP_PAGE_URL,
    markdownUrl: MCP_MARKDOWN_PATH,
    jsonLd: graph(
      webPage("WebPage", MCP_PAGE_URL, MCP_PAGE_TITLE, MCP_PAGE_DESCRIPTION),
      guideTrail(MCP_PAGE_TITLE, MCP_PAGE_PATH),
    ),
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
    jsonLd: graph(
      webPage("CollectionPage", GUIDES_URL, "Context guides", GUIDES_DESCRIPTION),
      breadcrumbJsonLd([["Guides", GUIDES_PATH]]),
      pageFaqJsonLd(GUIDE_QUESTIONS, GUIDES_PATH),
    ),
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
    jsonLd: graph(
      {
        "@type": "TechArticle",
        "@id": `${url}#article`,
        url,
        mainEntityOfPage: url,
        headline: guide.title,
        description: guide.description,
        author: { "@id": ORGANIZATION_ID },
        publisher: ORGANIZATION,
        isPartOf: PART_OF_SITE,
      },
      guideTrail(guide.title, guide.path),
      howToJsonLd(guide.title, guide.path, stepsOf(guide.markdown, guide.steps)),
      pageFaqJsonLd(guide.markdown, guide.path),
    ),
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
