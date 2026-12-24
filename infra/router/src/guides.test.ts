/**
 * The guide pages under /guides/<slug>. Each must be a 200 with its own text,
 * its markdown twin must match, the head must be self-canonical with
 * parseable JSON-LD, and any other address under /guides/ is a 404.
 */

import { describe, expect, it } from "vitest";
import { GUIDE_PAGES, GUIDE_PATHS, guideLede, guideRouteFor, renderGuidePageHtml, guideResponse } from "./guides";
import { SITEMAP_XML } from "./publicPages";

const page = (slug: string) => GUIDE_PAGES.find((p) => p.slug === slug)!;

describe("guide routes", () => {
  it("serves each slug as HTML and as its markdown twin, trailing slash folded", () => {
    for (const p of GUIDE_PAGES) {
      expect(guideRouteFor(`/guides/${p.slug}`)).toEqual({ kind: "page", page: p, markdown: false });
      expect(guideRouteFor(`/guides/${p.slug}/`)).toEqual({ kind: "page", page: p, markdown: false });
      expect(guideRouteFor(`/guides/${p.slug}.md`)).toEqual({ kind: "page", page: p, markdown: true });
    }
  });

  it("404s an unknown slug and bare /guides, and ignores other paths", () => {
    expect(guideRouteFor("/guides/not-a-guide")).toEqual({ kind: "unknown" });
    expect(guideRouteFor("/guides")).toEqual({ kind: "unknown" });
    expect(guideRouteFor("/guides/a/b")).toEqual({ kind: "unknown" });
    expect(guideRouteFor("/claude")).toBeNull();
  });

  it("answers GET and HEAD only", async () => {
    const response = guideResponse(page("claude-code"), false, "POST");
    expect(response.status).toBe(405);
  });
});

describe("guide pages", () => {
  it("HTML carries the page's own H1, self-canonical link, and parseable JSON-LD", () => {
    for (const p of GUIDE_PAGES) {
      const html = renderGuidePageHtml(p);
      const h1 = p.markdown.match(/^#\s+(.+)$/m)![1]!;
      expect(html).toContain(`<link rel="canonical" href="https://context.lc/guides/${p.slug}">`);
      expect(html).toContain(`<title>${h1.replace(/&/g, "&amp;")} | Context.LC</title>`);
      const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!;
      const blocks = JSON.parse(json) as Array<{ "@type": string; headline?: string }>;
      expect(blocks.map((b) => b["@type"])).toEqual(["TechArticle", "BreadcrumbList"]);
      expect(blocks[0]!.headline).toBe(h1);
      expect(html).not.toContain("FAQPage");
    }
  });

  it("the lede is the first paragraph, one line", () => {
    expect(guideLede(page("zero-curation").markdown)).toMatch(/^Most "memory for AI" products ask you to curate/);
    expect(guideLede(page("zero-curation").markdown)).not.toContain("\n");
  });

  it("the HTML's body is the same text as the markdown twin", () => {
    const html = renderGuidePageHtml(page("mcp-configuration"));
    expect(html).toContain("<code>https://mcp.context.lc/mcp</code>");
    expect(html).toContain("<h1>Connect to Context over MCP</h1>");
  });

  const article = (slug: string) => /<main>([\s\S]*)<\/main>/.exec(renderGuidePageHtml(page(slug)))![1]!;

  it("a list item's wrapped lines stay inside the item", () => {
    expect(article("mcp-configuration")).toContain(
      "That shares the server address with the team. It does not share the sign-in — each person runs <code>/mcp</code> and signs in as themselves.</li>",
    );
    expect(article("claude-code")).toContain("(email, or a calendar change that tells someone — each waits for your yes).</li>");
  });

  it("zero-curation's three steps are one numbered list", () => {
    const lists = article("zero-curation").match(/<ol>[\s\S]*?<\/ol>/g)!;
    expect(lists).toHaveLength(1);
    expect(lists[0]!.match(/<li><strong>The agent /g)).toHaveLength(3);
  });

  it("no page shows raw bold marks, and bold that wraps a line is bold", () => {
    for (const p of GUIDE_PAGES) expect(article(p.slug)).not.toContain("**");
    expect(article("mcp-configuration")).toContain("<strong>Add custom connector</strong>");
  });

  it("every web address outside code is a link to itself", () => {
    const hrefs = (slug: string) => [...article(slug).matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
    const own = (path: string) => [`https://context.lc${path}`, `https://context.lc${path}`];
    expect(hrefs("claude-code")).toEqual([own("/claude"), own("/agents"), own("/llms.txt")]);
    expect(hrefs("mcp-configuration")).toEqual([
      own("/claude"),
      own("/claude"),
      ["https://chatgpt.com/plugins", "chatgpt.com/plugins"],
      ...["/agents", "/claude", "/shared-ai-memory", "/llms.txt", "/llms-full.txt"].map(own),
    ]);
    expect(hrefs("zero-curation")).toEqual([]);
    for (const p of GUIDE_PAGES) {
      const prose = article(p.slug).replace(/<(pre|code|a)\b[\s\S]*?<\/\1>/g, "");
      expect(prose).not.toContain("https://");
    }
  });

  it("links get a phone-sized tap area under 880 wide only", () => {
    const rule = "@media (max-width:879px){main a{position:relative;padding:12px 0}li:has(a){margin:20px 0}}";
    for (const p of GUIDE_PAGES) expect(renderGuidePageHtml(p)).toContain(rule);
  });

  it("the markdown link sits below the article", () => {
    for (const p of GUIDE_PAGES) {
      const html = renderGuidePageHtml(p);
      const link = `<footer><a href="/guides/${p.slug}.md">Markdown</a></footer>`;
      expect(html.indexOf(link)).toBeGreaterThan(html.indexOf("</main>"));
    }
  });

  it("the sitemap lists all six addresses", () => {
    expect(GUIDE_PATHS).toHaveLength(6);
    for (const path of GUIDE_PATHS) expect(SITEMAP_XML).toContain(`https://context.lc${path}</loc>`);
  });
});
