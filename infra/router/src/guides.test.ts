/**
 * The guides under /guides/: each is a page with the approved search title and
 * description, and its markdown is served beside it.
 */

import { describe, expect, it } from "vitest";
import { GUIDE_PAGES } from "./guides";
import { publicPageFor, publicPageResponse } from "./publicPages";
import { route } from "./route";

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

const serve = (path: string, method = "GET") => publicPageResponse(publicPageFor(path)!, method);

describe("the guides", () => {
  it("are exactly the three approved pages", () => {
    expect(GUIDE_PAGES.map(({ path, title }) => [path, title])).toEqual([
      ["/guides/claude-code", "How to share notes between Claude Code and other AI tools"],
      ["/guides/mcp-configuration", "How to connect one set of notes to every AI tool you use"],
      ["/guides/zero-curation", "How to stop re-explaining your project to every AI"],
    ]);
  });

  it.each(["/guides/claude", "/guides/claude-code/x", "/guides/zero-curation/x", "/guides/zero-curation.md/"])(
    "%s is not a guide",
    (path) => expect(publicPageFor(path)).toBeNull(),
  );

  describe.each(GUIDE_PAGES)("$path", (guide) => {
    it("routes the same for a person and a crawler, trailing slash folded", () => {
      for (const ua of [BROWSER, GOOGLEBOT]) {
        for (const path of [guide.path, `${guide.path}/`]) {
          expect(route(new URL(`https://context.lc${path}`), ua)).toEqual({ kind: "public-page", page: { guide, markdown: false } });
        }
      }
    });

    it("has its own title, description, canonical and article data", async () => {
      const html = await serve(guide.path).text();
      expect(html).toContain(`<title>${guide.title}</title>`);
      expect(html).toContain(`<meta name="description" content="${guide.description.replace(/'/g, "&#39;")}">`);
      expect(html).toContain(`<link rel="canonical" href="https://context.lc${guide.path}">`);
      const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!);
      expect(data).toMatchObject({ "@type": "TechArticle", headline: guide.title, url: `https://context.lc${guide.path}` });
      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html).toContain(`<h1>${/^# (.+)/.exec(guide.markdown)![1]}</h1>`);
      expect(html).not.toMatch(/\*\*|```|\]\(/);
    });

    it("serves its markdown as it is, and answers GET and HEAD only", async () => {
      const markdown = serve(`${guide.path}.md`);
      expect(markdown.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
      expect(await markdown.text()).toBe(guide.markdown);
      expect(await serve(guide.path, "HEAD").text()).toBe("");
      expect(serve(guide.path, "POST").status).toBe(405);
    });

    it("calls Cursor by its new name", () => {
      expect(guide.markdown).toContain("Grok Build (formerly Cursor)");
    });
  });

  it("claude-code scopes automatic chat capture to the coding-tool plugin", () => {
    const { markdown } = GUIDE_PAGES.find(({ path }) => path === "/guides/claude-code")!;
    expect(markdown).not.toContain("A note saved by a tool with private access may be private");
    expect(markdown).not.toContain("Context doesn't copy your chats automatically");
    expect(markdown).toContain("this applies only to that coding-tool plugin, not to a Claude or ChatGPT connection");
    expect(markdown).toContain("Capture is on by default; turn it off with `npx @supa-media/context config set capture off`.");
  });

  it("zero-curation says Tex tidies without asking, and how to turn it off", () => {
    const { markdown } = GUIDE_PAGES.find(({ path }) => path === "/guides/zero-curation")!;
    expect(markdown).toContain("It can move, archive and merge notes without asking first.");
    expect(markdown).toContain('you can turn off "Tidy my notes" in your Tex settings');
  });
});

describe("/guides", () => {
  it("is an indexable page that lists every guide, for people and crawlers alike", async () => {
    for (const userAgent of [BROWSER, GOOGLEBOT]) {
      expect(route(new URL("https://context.lc/guides"), userAgent)).toEqual({ kind: "public-page", page: "guides" });
    }
    const html = await serve("/guides").text();
    expect(html).not.toContain("noindex");
    expect(html).toContain('<link rel="canonical" href="https://context.lc/guides">');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    for (const guide of GUIDE_PAGES) expect(html).toContain(`href="https://context.lc${guide.path}"`);
    expect(html).not.toMatch(/\*\*|\]\(/);
    expect(publicPageFor("/guides/")).toBe("guides");
  });
});
