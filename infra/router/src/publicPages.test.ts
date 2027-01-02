/**
 * The apex's indexable surface for search and answer engines: the sitemap,
 * robots.txt's sitemap line, llms.txt, the homepage's structured data, the
 * `/shared-ai-memory` page, and the addresses that used to answer every
 * crawler with the sign-in card and the homepage as canonical.
 */
import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { route } from "./route";
import { LLMS_TEXT } from "./agentDocs";
import { HOME_FAQ } from "./faq";
import { injectHomeHead, homeDocumentResponse } from "./homeSite";
import { HOME_DESCRIPTION, HOME_TITLE } from "./preview/meta";
import { MCP_ENDPOINT } from "./agentFront";
import {
  MCP_PAGE_DESCRIPTION,
  MCP_PAGE_MARKDOWN,
  MCP_PAGE_TITLE,
  NOT_FOUND_HTML,
  SHARED_MEMORY_DESCRIPTION,
  SHARED_MEMORY_FAQ,
  SHARED_MEMORY_H1,
  SHARED_MEMORY_TITLE,
  SITEMAP_PATHS,
  renderGuidesIndexHtml,
} from "./publicPages";
import { isPageLookFile } from "./pageShell";

const ENV = { EXPO_ORIGIN: "https://context.expo.app", CONVEX_ORIGIN: "https://example-deployment.convex.site" };
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

const BROWSER =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const OAI_SEARCHBOT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36; compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot";
const PERPLEXITYBOT =
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)";

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("upstream fetch attempted");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

function get(url: string, userAgent?: string, method = "GET"): Promise<Response> {
  const headers = userAgent ? { "User-Agent": userAgent } : undefined;
  return worker.fetch(new Request(url, { method, headers }), ENV, CTX) as Promise<Response>;
}

/** Words new marketing copy must not carry: the held launch, and other note apps. */
const FORBIDDEN = /\bTex\b|tex\.lc|Notion|Obsidian|Instinct|\bMem\b|directory|approved|listed/i;

function jsonLd(html: string): Record<string, unknown> {
  const block = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  expect(block).not.toBeNull();
  return JSON.parse(block![1]!) as Record<string, unknown>;
}

function graphNode(data: Record<string, unknown>, type: string): Record<string, unknown> {
  const node = (data["@graph"] as Record<string, unknown>[]).find((entry) => entry["@type"] === type);
  expect(node, type).toBeDefined();
  return node!;
}

describe("/sitemap.xml", () => {
  it("is XML listing exactly the indexable pages, for a crawler and a person, with no upstream", async () => {
    for (const ua of [GOOGLEBOT, BROWSER, undefined]) {
      const response = await get("https://context.lc/sitemap.xml", ua);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
      const body = await response.text();
      expect(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
      expect(body).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
      const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
      expect(locs).toEqual([
        "https://context.lc/",
        "https://context.lc/claude",
        "https://context.lc/claude.md",
        "https://context.lc/agents",
        "https://context.lc/agents.md",
        "https://context.lc/grokbot",
        "https://context.lc/grokbot.md",
        "https://context.lc/llms.txt",
        "https://context.lc/llms-full.txt",
        "https://context.lc/shared-ai-memory",
        "https://context.lc/mcp",
        "https://context.lc/mcp.md",
        "https://context.lc/guides",
        "https://context.lc/guides/start-here",
        "https://context.lc/guides/start-here.md",
        "https://context.lc/guides/where-notes-go",
        "https://context.lc/guides/where-notes-go.md",
        "https://context.lc/guides/meeting-notes",
        "https://context.lc/guides/meeting-notes.md",
        "https://context.lc/guides/websites",
        "https://context.lc/guides/websites.md",
        "https://context.lc/guides/moving-from-mem",
        "https://context.lc/guides/moving-from-mem.md",
        "https://context.lc/guides/claude-code",
        "https://context.lc/guides/claude-code.md",
        "https://context.lc/guides/mcp-configuration",
        "https://context.lc/guides/mcp-configuration.md",
        "https://context.lc/guides/zero-curation",
        "https://context.lc/guides/zero-curation.md",
        "https://context.lc/compare/notion",
        "https://context.lc/compare/notion.md",
        "https://context.lc/compare/obsidian",
        "https://context.lc/compare/obsidian.md",
        "https://context.lc/compare/mem",
        "https://context.lc/compare/mem.md",
      ]);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("answers HEAD with no body", async () => {
    const response = await get("https://context.lc/sitemap.xml", BROWSER, "HEAD");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    expect(await response.text()).toBe("");
  });

  // The invariant the list exists for: nothing in it is a stub, a redirect, or noindex.
  it.each(SITEMAP_PATHS)("%s is a 200, indexable, self-canonical page for Googlebot", async (path) => {
    const response = await get(`https://context.lc${path}`, GOOGLEBOT);
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Robots-Tag")).toBeNull();
    const body = await response.text();
    expect(body).not.toMatch(/noindex/i);
    expect(body).not.toContain("Sign in to open this link");
    if ((response.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      expect(body).toContain(`<link rel="canonical" href="https://context.lc${path}">`);
    }
  });

  it("gives every page a title, a description of its own, an icon and a card picture", async () => {
    const descriptions = new Set<string>();
    const pages = SITEMAP_PATHS.filter((path) => !/\.(md|txt)$/.test(path));
    for (const path of pages) {
      const html = await (await get(`https://context.lc${path}`, GOOGLEBOT)).text();
      const description = /<meta name="description" content="([^"]+)">/.exec(html)?.[1];
      expect(description, path).toBeDefined();
      descriptions.add(description!);
      expect(html, path).toMatch(/<title>[^<]+<\/title>/);
      expect(html, path).toContain('<link rel="icon"');
      expect(html, path).toContain('<meta property="og:image"');
    }
    expect(descriptions.size).toBe(pages.length);
  });

  it("is served on context.lc", () => {
    expect(route(new URL("https://context.lc/sitemap.xml"), BROWSER)).toEqual({ kind: "public-page", page: "sitemap" });
  });
});

describe("robots.txt", () => {
  it("names the sitemap and the content signals", async () => {
    const body = await (await get("https://context.lc/robots.txt", GOOGLEBOT)).text();
    expect(body).toContain("Content-Signal: search=yes,ai-input=yes,ai-train=no");
    expect(body).toContain("Sitemap: https://context.lc/sitemap.xml");
  });

  // Semrush's free checker gave up after reading this file and called the site blank (2026-12-30).
  it("allows the free SEO checker by name, ahead of the Semrush crawler it blocks", async () => {
    const body = await (await get("https://context.lc/robots.txt", GOOGLEBOT)).text();
    const allowed = body.indexOf("User-agent: SemrushBot-FT\nAllow: /\n");
    expect(allowed).toBeGreaterThan(-1);
    expect(allowed).toBeLessThan(body.indexOf("User-agent: SemrushBot-SWA\nDisallow: /\n"));
  });
});

describe("/llms.txt", () => {
  it("is plain text with the settled summary", async () => {
    const response = await get("https://context.lc/llms.txt", OAI_SEARCHBOT);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const body = await response.text();
    expect(body).toBe(LLMS_TEXT);
    // The connection facts come first, ahead of the heading and the summary.
    expect(body.split("\n").slice(0, 5)).toEqual([
      "MCP endpoint: https://mcp.context.lc/mcp",
      "Transport: Streamable HTTP",
      "Auth: OAuth (no API key)",
      "",
      "# Context",
    ]);
    for (const sentence of [
      "Shared Markdown notes for people, groups, and the AI tools they use.",
      "An agent connects at https://mcp.context.lc/mcp and signs in with OAuth.",
      "The same plain Markdown files give every connected tool shared memory, instead of a separate memory inside each assistant.",
      "Claude, Claude Code, ChatGPT (on plans that allow custom servers), Codex, Grok Build (formerly Cursor), and other MCP clients can read and write the same notes.",
      "Context does not charge for an account.",
      "Anyone can sign up.",
      "One connection reaches every workspace that account belongs to, addressed as @name.",
      "Notes are plain Markdown in storage the person owns, and they can download everything as folders.",
    ]) {
      expect(body).toContain(sentence);
    }
  });

  it("links only real indexable pages", () => {
    const links = [...LLMS_TEXT.matchAll(/\]\((https:\/\/context\.lc[^)]*)\)/g)].map((match) => match[1]);
    expect(links.sort()).toEqual(
      [
        "https://context.lc/agents",
        "https://context.lc/agents.md",
        "https://context.lc/claude",
        "https://context.lc/claude.md",
        "https://context.lc/compare/mem.md",
        "https://context.lc/compare/notion.md",
        "https://context.lc/compare/obsidian.md",
        "https://context.lc/grokbot",
        "https://context.lc/grokbot.md",
        "https://context.lc/guides/claude-code.md",
        "https://context.lc/guides/mcp-configuration.md",
        "https://context.lc/guides/meeting-notes.md",
        "https://context.lc/guides/moving-from-mem.md",
        "https://context.lc/guides/start-here.md",
        "https://context.lc/guides/websites.md",
        "https://context.lc/guides/where-notes-go.md",
        "https://context.lc/guides/zero-curation.md",
        "https://context.lc/llms-full.txt",
        "https://context.lc/mcp",
        "https://context.lc/mcp.md",
        "https://context.lc/shared-ai-memory",
      ].sort(),
    );
    for (const link of links) expect(SITEMAP_PATHS).toContain(link!.slice("https://context.lc".length));
    // Other products are named only in the guide for people leaving Mem and in the list of comparisons (Dev2, 2026-12-30).
    const rest = LLMS_TEXT.replace(/^- \[Move from Mem to Context\].*$/m, "").replace(/## Comparisons\n[\s\S]*?(?=\n## )/, "");
    expect(rest).not.toMatch(FORBIDDEN);
  });
});

describe("the homepage a crawler reads", () => {
  it("keeps WebSite and Organization, and adds SoftwareApplication and FAQPage", async () => {
    const html = await (await get("https://context.lc/", OAI_SEARCHBOT)).text();
    const data = jsonLd(html);
    graphNode(data, "WebSite");
    graphNode(data, "Organization");
    const app = graphNode(data, "SoftwareApplication");
    expect(app.offers).toEqual({
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
      description: "Context does not charge for an account. Anyone can sign up with an email or a phone number.",
    });
    const faq = graphNode(data, "FAQPage");
    const questions = (faq.mainEntity as { name: string; acceptedAnswer: { text: string } }[]).map((entry) => entry.name);
    expect(questions).toEqual([
      "What is Context.LC?",
      "How do I add Context to Claude?",
      "Is Context free?",
      "Where do my notes live?",
    ]);
  });

  it("shows every question and answer the FAQPage data names", async () => {
    const html = await (await get("https://context.lc/", GOOGLEBOT)).text();
    for (const entry of HOME_FAQ) {
      expect(html).toContain(`<h3>${entry.question}</h3>`);
      expect(html).toContain(`<p>${entry.answer}</p>`);
    }
    expect(html).toContain('href="https://context.lc/shared-ai-memory"');
    expect(html).toContain('href="https://context.lc/mcp"');
    expect(html).toContain(`<meta name="description" content="${HOME_DESCRIPTION}">`);
    expect(html).not.toMatch(/Notion|Obsidian|\bTex\b/);
  });

  it("gives every card the same description, short enough for a search result, and names the endpoint in the page", async () => {
    expect(HOME_DESCRIPTION).toMatch(/\bMCP server\b/);
    expect(HOME_DESCRIPTION.length).toBeLessThanOrEqual(170);
    expect(HOME_DESCRIPTION).not.toMatch(FORBIDDEN);
    const html = await (await get("https://context.lc/", OAI_SEARCHBOT)).text();
    expect(html).toContain("https://mcp.context.lc/mcp");
    for (const tag of [
      `<meta name="description" content="${HOME_DESCRIPTION}">`,
      `<meta property="og:description" content="${HOME_DESCRIPTION}">`,
      `<meta name="twitter:description" content="${HOME_DESCRIPTION}">`,
    ]) {
      expect(html).toContain(tag);
    }
  });
});

describe("/mcp", () => {
  it.each([
    ["a person", BROWSER],
    ["Googlebot", GOOGLEBOT],
    ["OAI-SearchBot", OAI_SEARCHBOT],
    ["PerplexityBot", PERPLEXITYBOT],
  ])("is the same indexable page for %s", async (_name, ua) => {
    for (const path of ["/mcp", "/mcp/"]) {
      const response = await get(`https://context.lc${path}`, ua);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("X-Robots-Tag")).toBeNull();
      const html = await response.text();
      expect(html).toContain("<title>Connect to Context.LC over MCP</title>");
      expect(MCP_PAGE_TITLE).toBe("Connect to Context.LC over MCP");
      expect(html).toContain("<h1>Connect to Context.LC over MCP</h1>");
      expect(html).toContain(`<meta name="description" content="${MCP_PAGE_DESCRIPTION}">`);
      expect(html).toContain('<link rel="canonical" href="https://context.lc/mcp">');
      expect(html).not.toContain('<link rel="canonical" href="https://context.lc/">');
      expect(html).not.toMatch(/noindex/i);
      expect(html).not.toContain("Sign in to open this link");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("states the endpoint, the transport and the sign-in before anything else, with the three links", async () => {
    const html = await (await get("https://context.lc/mcp", GOOGLEBOT)).text();
    expect(MCP_ENDPOINT).toBe("https://mcp.context.lc/mcp");
    const main = html.slice(html.indexOf("<main>"));
    const firstSection = main.slice(0, main.indexOf("<h2>"));
    expect(firstSection).toContain("<li>MCP endpoint: <code>https://mcp.context.lc/mcp</code></li>");
    expect(firstSection).toContain("<li>Transport: Streamable HTTP</li>");
    expect(firstSection).toContain("<li>Auth: OAuth (no API key)</li>");
    for (const path of ["/claude", "/agents", "/shared-ai-memory"]) {
      expect(firstSection).toContain(`<a href="https://context.lc${path}">`);
    }
    expect(MCP_PAGE_DESCRIPTION).toContain("https://mcp.context.lc/mcp");
    expect(MCP_PAGE_DESCRIPTION).toContain("OAuth");
  });

  it("is the same words as markdown at /mcp.md", async () => {
    const response = await get("https://context.lc/mcp.md", OAI_SEARCHBOT);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const body = await response.text();
    expect(body).toBe(MCP_PAGE_MARKDOWN);
    expect(body).toContain("- MCP endpoint: `https://mcp.context.lc/mcp`");
    expect(body).toContain("- Auth: OAuth (no API key)");
  });

  it("makes no claim the guardrails rule out", async () => {
    const html = await (await get("https://context.lc/mcp", BROWSER)).text();
    expect(html.slice(html.indexOf("<main>"), html.indexOf("</main>"))).not.toMatch(FORBIDDEN);
    expect(html).not.toMatch(/\$\d|per month|\/mo\b|notes? limit|up to [\d,]+ notes/i);
    expect(html).toContain("Context does not charge for an account. Anyone can sign up with an email or a phone number.");
    expect(html).not.toMatch(/waitlist|invite only/i);
  });

  it("refuses writes", async () => {
    expect((await get("https://context.lc/mcp", BROWSER, "POST")).status).toBe(405);
    const head = await get("https://context.lc/mcp", BROWSER, "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
});

describe("/shared-ai-memory", () => {
  it.each([
    ["a person", BROWSER],
    ["Googlebot", GOOGLEBOT],
    ["OAI-SearchBot", OAI_SEARCHBOT],
    ["PerplexityBot", PERPLEXITYBOT],
  ])("is the same indexable page for %s", async (_name, ua) => {
    const response = await get("https://context.lc/shared-ai-memory", ua);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("X-Robots-Tag")).toBeNull();
    const html = await response.text();
    expect(html).toContain(
      "<title>Shared AI memory across ChatGPT, Claude, and Grok Build, backed by notes you own | Context.LC</title>",
    );
    expect(SHARED_MEMORY_TITLE).toBe(
      "Shared AI memory across ChatGPT, Claude, and Grok Build, backed by notes you own | Context.LC",
    );
    expect(html).toContain(`<meta name="description" content="${SHARED_MEMORY_DESCRIPTION}">`);
    expect(SHARED_MEMORY_DESCRIPTION).toBe(
      "Share memory between ChatGPT, Claude, Grok Build (formerly Cursor), and other MCP-compatible clients with Context.LC. " +
        "The same plain Markdown notes stay in files you own.",
    );
    expect(html).toContain('<link rel="canonical" href="https://context.lc/shared-ai-memory">');
    expect(html).toContain(`<h1>${SHARED_MEMORY_H1}</h1>`);
    expect(SHARED_MEMORY_H1).toBe("Shared AI memory, backed by notes you own");
    expect(html).not.toMatch(/noindex/i);
    expect(html).toContain("<code>https://mcp.context.lc/mcp</code>");
    expect(html).toContain('<a href="/claude">');
    for (const heading of [
      "How Context gives AI tools shared memory",
      "Share memory between ChatGPT and Claude",
      "An MCP memory server in files you own",
      "Persistent context across Claude Code and Grok Build (formerly Cursor)",
      "What stays true",
    ]) {
      expect(html).toContain(`>${heading}</h2>`);
    }
  });

  it("has six questions, shown on the page and matched word for word by its FAQPage data", async () => {
    const html = await (await get("https://context.lc/shared-ai-memory/", BROWSER)).text();
    expect(SHARED_MEMORY_FAQ).toHaveLength(6);
    const faq = graphNode(jsonLd(html), "FAQPage");
    const entries = faq.mainEntity as { name: string; acceptedAnswer: { text: string } }[];
    expect(entries.map((entry) => [entry.name, entry.acceptedAnswer.text])).toEqual(
      SHARED_MEMORY_FAQ.map((entry) => [entry.question, entry.answer]),
    );
    for (const entry of SHARED_MEMORY_FAQ) {
      expect(html).toContain(`<h3>${entry.question}</h3>`);
      expect(html).toContain(`<p>${entry.answer}</p>`);
    }
  });

  it("makes no claim the guardrails rule out", async () => {
    const html = await (await get("https://context.lc/shared-ai-memory", BROWSER)).text();
    // The page's own words. The cards under Keep reading are other guides', and one of them is about Mem.
    expect(html.slice(html.indexOf("<main>"), html.indexOf("<h2>Keep reading</h2>"))).not.toMatch(FORBIDDEN);
    expect(html).not.toMatch(/\$\d|per month|\/mo\b|notes? limit|up to [\d,]+ notes/i);
    expect(html).toContain("Context does not charge for an account. Anyone can sign up with an email or a phone number.");
    expect(html).not.toMatch(/waitlist|invite only/i);
  });

  it("refuses writes", async () => {
    expect((await get("https://context.lc/shared-ai-memory", BROWSER, "POST")).status).toBe(405);
  });
});

describe("the look the pages share", () => {
  const PUBLIC = new URL("../../../apps/mobile/public", import.meta.url);

  it("serves every file a page loads, to a person and to a crawler that draws the page", async () => {
    const pages = ["/guides", "/guides/start-here", "/guides/where-notes-go", "/guides/websites", "/compare/mem", "/mcp", "/claude", "/writing"];
    const html = (await Promise.all(pages.map(async (path) => (await get(`https://context.lc${path}`, BROWSER)).text()))).join("\n");
    const files = new Set([...(html + NOT_FOUND_HTML).matchAll(/(?:href|src|srcset)="(\/[^"]+\.(?:css|js|svg))"/g)].map((match) => match[1]!));
    files.delete("/first-touch.js"); // the Worker's own
    expect(files.size).toBeGreaterThan(20);
    for (const file of [...files, "/Libron-Regular.woff2", "/InstrumentSans-latin.woff2"]) {
      expect(existsSync(new URL(`.${file}`, `${PUBLIC.href}/`)), file).toBe(true);
      for (const ua of [BROWSER, GOOGLEBOT]) {
        expect(route(new URL(`https://context.lc${file}`), ua), file).toEqual({ kind: "proxy", upstream: "expo", path: file });
      }
    }
  });

  it("opens only that closed set of files to a crawler", () => {
    for (const path of ["/static/public/x.html", "/static/public/art/../page.js.map", "/static/public/", "/@ada/style.css"]) {
      expect(isPageLookFile(path), path).toBe(false);
    }
  });

  it("links every card on /guides to a page that answers", async () => {
    const html = renderGuidesIndexHtml();
    const cards = [...html.matchAll(/<a class="card[^"]*" href="([^"]+)"/g)].map((match) => match[1]!);
    expect(cards).toHaveLength(12);
    for (const path of [...cards, "/guides/start-here"]) {
      const response = await get(`https://context.lc${path}`, BROWSER);
      expect(response.status, path).toBe(200);
      expect(await response.text(), path).toContain('<a class="up" href="/guides">');
    }
  });

  it("links the parts of a guide to headings that are there", async () => {
    const html = await (await get("https://context.lc/guides/start-here", BROWSER)).text();
    const parts = [...html.matchAll(/<a href="#([^"]+)">/g)].map((match) => match[1]!);
    expect(parts).toContain("do-these-four-things-first");
    for (const part of parts) expect(html).toContain(`id="${part}"`);
    expect(renderGuidesIndexHtml()).toContain('href="/guides/start-here#do-these-four-things-first"');
  });
});

describe("addresses that used to be the sign-in card with the homepage as canonical", () => {
  it.each([
    ["/privacy", "https://context.lc/legal/privacy/"],
    ["/privacy/", "https://context.lc/legal/privacy/"],
    ["/terms", "https://context.lc/legal/terms/"],
    ["/terms?ref=x", "https://context.lc/legal/terms/"],
  ])("%s moves to its complete public document", async (path, location) => {
    for (const ua of [GOOGLEBOT, BROWSER]) {
      const response = await get(`https://context.lc${path}`, ua);
      expect(response.status).toBe(301);
      expect(response.headers.get("Location")).toBe(location);
    }
  });

  it("the terms document is a static file for everyone, like the privacy one", () => {
    for (const path of ["/legal/terms", "/legal/terms/"]) {
      for (const ua of [GOOGLEBOT, BROWSER]) {
        expect(route(new URL(`https://context.lc${path}`), ua)).toEqual({ kind: "proxy", upstream: "expo", path });
      }
    }
  });

  it.each(["/connect", "/connect/", "/connect?provider=r2&step=2"])(
    "bare %s moves to /mcp for a crawler and a person",
    async (path) => {
      for (const ua of [GOOGLEBOT, OAI_SEARCHBOT, BROWSER, undefined]) {
        const response = await get(`https://context.lc${path}`, ua);
        expect(response.status).toBe(301);
        expect(response.headers.get("Location")).toBe("https://context.lc/mcp");
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it("a path under /connect is never moved to /mcp: its token stays with the app", () => {
    const slack = `/connect/slack/${"a".repeat(24)}`;
    // The Slack connect link keeps its own card for a crawler.
    expect(route(new URL(`https://context.lc${slack}`), GOOGLEBOT).kind).toBe("preview");
    for (const path of [
      slack,
      `${slack}/`,
      "/connect/google?code=abc&state=def",
      "/connect/cli",
      "/connect/github/some-one-use-token",
      "/connect/",
      "/connectx",
      "/connect.md",
    ]) {
      for (const ua of [GOOGLEBOT, BROWSER]) {
        const decision = route(new URL(`https://context.lc${path}`), ua);
        if (path === "/connect/") {
          expect(decision).toEqual({ kind: "redirect", location: "https://context.lc/mcp" });
          continue;
        }
        expect(decision.kind, `${path} ${ua}`).not.toBe("redirect");
        expect(JSON.stringify(decision)).not.toContain("/mcp");
      }
      if (path !== "/connect/") {
        expect(route(new URL(`https://context.lc${path}`), BROWSER)).toEqual({ kind: "proxy", upstream: "expo", path });
      }
    }
  });

  it("a homepage website page is its own card, with its own canonical", async () => {
    fetchSpy.mockImplementation(async () =>
      Response.json({ title: "devlog", description: "What we are improving.", siteName: "Context.LC", cardVersion: null }),
    );
    const response = await get("https://context.lc/devlog", GOOGLEBOT);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("<title>devlog</title>");
    expect(html).toContain('<link rel="canonical" href="https://context.lc/devlog">');
    expect(html).not.toContain("Sign in to open this link");
    expect(JSON.parse(String((fetchSpy.mock.calls[0]![1] as RequestInit).body))).toEqual({
      handle: "context-lc",
      routePath: "/devlog",
    });
  });

  it("an address the homepage website does not have is a 404", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: null, description: null, siteName: null, cardVersion: null }));
    const response = await get("https://context.lc/use-cases-that-do-not-exist", GOOGLEBOT);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("Sign in to open this link");
  });

  it("a control plane that cannot be asked is a 503, never a 404 for a page that may exist", async () => {
    const response = await get("https://context.lc/devlog", GOOGLEBOT);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("300");
  });

  it("a path the site's router would refuse is a 404 that asks nobody", async () => {
    for (const path of ["/a%2fb", "/x%5cy", "/.env", "/x/.hidden"]) {
      const decision = route(new URL(`https://context.lc${path}`), GOOGLEBOT);
      expect(decision.kind === "not-found" || decision.kind === "preview", path).toBe(true);
    }
    expect(route(new URL("https://context.lc/a%2fb"), GOOGLEBOT)).toEqual({ kind: "not-found" });
    expect(route(new URL("https://context.lc/.x/y"), GOOGLEBOT)).toEqual({ kind: "not-found" });
    expect(route(new URL("https://context.lc/use-cases/"), GOOGLEBOT)).toEqual({ kind: "home-page-preview", routePath: "/use-cases" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a retired homepage address still moves for a crawler", async () => {
    const response = await get("https://context.lc/pricing", GOOGLEBOT);
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe("https://context.lc/");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a console address still gets the frozen card and asks nobody", async () => {
    const response = await get("https://context.lc/console/@alice/notes", GOOGLEBOT);
    expect(await response.text()).toContain("Sign in to open this link");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("plain HTTP", () => {
  it.each([
    ["http://context.lc/claude?x=1", "https://context.lc/claude?x=1"],
    ["http://www.context.lc/a", "https://context.lc/a"],
  ])("%s moves to HTTPS in one hop", (from, to) => {
    expect(route(new URL(from), BROWSER)).toEqual({ kind: "redirect", location: to });
  });

  it("leaves local development and previews alone", () => {
    expect(route(new URL("http://localhost:8787/claude"), BROWSER)).toEqual({ kind: "agent-doc", doc: "claude" });
    expect(route(new URL("http://context-router.example.workers.dev/claude"), BROWSER)).toEqual({ kind: "agent-doc", doc: "claude" });
  });
});

describe("the app shell's head on /", () => {
  const SHELL = `<!DOCTYPE html><html><head><title>Context</title><meta name="description" content="x"></head><body><div id="root"></div></body></html>`;

  it("carries the homepage's title, canonical and OpenGraph tags", () => {
    const html = injectHomeHead(SHELL);
    expect(html).toContain(`<title>${HOME_TITLE}</title>`);
    expect(html).not.toContain("<title>Context</title>");
    expect(html).toContain('<link rel="canonical" href="https://context.lc/"');
    expect(html).toContain('<meta property="og:url" content="https://context.lc/">');
    expect(html).toContain(`<meta property="og:description" content="${HOME_DESCRIPTION}">`);
    expect(html).toContain('<meta property="og:image" content="https://context.lc/og/less-chaos.png">');
    expect(html.indexOf('rel="canonical"')).toBeLessThan(html.indexOf("</head>"));
    expect(injectHomeHead(html)).toBe(html);
  });

  it("is added to / only, never to another app address", async () => {
    const upstream = () => new Response(SHELL, { headers: { "Content-Type": "text/html" } });
    const home = await (await homeDocumentResponse(upstream(), Promise.resolve(null), "/")).text();
    expect(home).toContain('<link rel="canonical" href="https://context.lc/"');
    const alias = await (await homeDocumentResponse(upstream(), Promise.resolve(null), "/a")).text();
    expect(alias).not.toContain('rel="canonical"');
  });

  it("the static shell's description is the homepage's", async () => {
    const { readFileSync } = await import("node:fs");
    const shell = readFileSync(new URL("../../../apps/mobile/public/index.html", import.meta.url), "utf8");
    expect(shell).toContain(`content="${HOME_DESCRIPTION}"`);
  });
});

describe("public landing attribution and writing indexing", () => {
  it("adds first-touch capture to every HTML landing but not markdown", async () => {
    for (const path of ["/shared-ai-memory", "/mcp", "/agents", "/claude", "/grokbot", "/guides", "/writing"]) {
      const response = await get("https://context.lc" + path);
      expect(response.status, path).toBe(200);
      expect(await response.text(), path).toContain('<script src="/first-touch.js" defer></script>');
    }
    expect(await (await get("https://context.lc/agents.md")).text()).not.toContain("first-touch.js");
  });
  it("keeps the empty writing page out of search", async () => {
    const html = await (await get("https://context.lc/writing")).text();
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(SITEMAP_PATHS).not.toContain("/writing");
  });
});
