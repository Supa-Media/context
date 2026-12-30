/**
 * The guides under /guides/: each is a page with the approved search title and
 * description, and its markdown is served beside it.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LLMS_TEXT } from "./agentPrimer";
import { GUIDE_PAGES } from "./guides";
import { publicPageFor, publicPageResponse } from "./publicPages";
import { route } from "./route";

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

/** The three written for search (SUPA-328). The others are about using the app. */
const SEARCH_GUIDES = GUIDE_PAGES.filter(({ path }) => /claude-code|mcp-configuration|zero-curation/.test(path));

const serve = (path: string, method = "GET") => publicPageResponse(publicPageFor(path)!, method);

describe("the guides", () => {
  it("are exactly the approved pages", () => {
    expect(GUIDE_PAGES.map(({ path, title }) => [path, title])).toEqual([
      ["/guides/start-here", "Start here: what Context is and how to use it"],
      ["/guides/where-notes-go", "Where your notes go in Context"],
      ["/guides/meeting-notes", "How to take meeting notes in Context"],
      ["/guides/websites", "How to make a website with Context"],
      ["/guides/moving-from-mem", "Mem alternative: how to move from Mem to Context"],
      ["/guides/claude-code", "How to share notes between Claude Code and other AI tools"],
      ["/guides/mcp-configuration", "How to connect one set of notes to every AI tool you use"],
      ["/guides/zero-curation", "How to stop re-explaining your project to every AI"],
    ]);
  });

  it("are all in the index an agent reads", () => {
    for (const { path } of GUIDE_PAGES) expect(LLMS_TEXT).toContain(`${path}.md)`);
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
      expect(data["@graph"][0]).toMatchObject({ "@type": "TechArticle", description: guide.description, headline: guide.title, url: `https://context.lc${guide.path}` });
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

  });

  it.each(SEARCH_GUIDES)("$path calls Cursor by its new name", (guide) => {
    expect(guide.markdown).toContain("Grok Build (formerly Cursor)");
  });

  it("moving-from-mem names the import by the words on its buttons", () => {
    const { markdown } = GUIDE_PAGES.find(({ path }) => path === "/guides/moving-from-mem")!;
    const app = (file: string) => readFileSync(new URL(`../../../apps/mobile/features/console/storage/${file}`, import.meta.url), "utf8");
    expect(app("SettingsStorageChoice.tsx")).toContain('title="Obsidian vault"');
    expect(app("VaultImport.tsx")).toContain('title: "Keep in one folder"');
    expect(app("VaultImport.tsx")).toContain('"Import complete"');
    for (const words of ["**Obsidian vault**", "**Keep in one folder**", "**Import**", "**Choose**", "**Storage**", "**Import complete**"]) expect(markdown).toContain(words);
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

  it("serves the approved chat and download wording in the HTML and Markdown twins", () => {
    const chat = "**Your chats:** a connected tool can save a summary of what matters as a note, because Context tells it to save what matters. Our separate Context plugin for coding tools works differently, and this applies only to that coding-tool plugin, not to a Claude or ChatGPT connection: once you sign in to it, it saves your messages and the tool's replies when a session ends. Capture is on by default; turn it off with `npx @supa-media/context config set capture off`.";
    const download = "Yes. You can download your notes as folders of plain Markdown files, holding the notes you can see. Images and attachments are not included.";
    for (const guide of SEARCH_GUIDES) {
      if (guide.path !== "/guides/claude-code") expect(guide.markdown).toContain(chat);
      expect(guide.markdown).toContain(download);
      expect(guide.markdown).not.toMatch(/download everything|complete copy|automatically|conversation itself|sometimes without being asked/i);
      expect(serve(`${guide.path}.md`).headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    }
  });
});

describe("/guides", () => {
  it("is an indexable page that lists every guide, for people and crawlers alike", async () => {
    for (const userAgent of [BROWSER, GOOGLEBOT]) {
      expect(route(new URL("https://context.lc/guides"), userAgent)).toEqual({ kind: "public-page", page: "guides" });
    }
    const html = await serve("/guides").text();
    const description = "Guides to Context: connect Claude and other AI tools to one set of shared notes, and stop explaining your project again.";
    expect(html).toContain(`<meta name="description" content="${description}">`);
    expect(html).toContain(`<meta property="og:description" content="${description}">`);
    expect(html).not.toContain("noindex");
    expect(html).toContain('<link rel="canonical" href="https://context.lc/guides">');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    for (const guide of GUIDE_PAGES) expect(html).toContain(`href="${guide.path}"`);
    expect(html).not.toMatch(/\*\*|\]\(/);
    expect(publicPageFor("/guides/")).toBe("guides");
    expect(route(new URL("https://context.lc/guides.md"), GOOGLEBOT)).toEqual({ kind: "not-found" });
  });
});
