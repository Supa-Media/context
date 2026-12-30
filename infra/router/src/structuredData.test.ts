/**
 * The questions, steps and breadcrumbs search engines are given, checked
 * against the page a reader sees: data that says more than the page is the
 * failure these exist to catch.
 */

import { describe, expect, it } from "vitest";
import { agentDocFor, agentDocResponse, LLMS_FULL_TEXT } from "./agentDocs";
import { COMPARE_PAGES } from "./compare";
import { GUIDE_PAGES } from "./guides";
import { publicPageFor, publicPageResponse, renderGuidePageHtml } from "./publicPages";
import { howToJsonLd, pageFaqJsonLd, plainWords, questionsOf, stepsOf } from "./structuredData";

type Node = Record<string, any>;

const PAGES = ["/guides", "/mcp", "/shared-ai-memory", "/agents", "/claude", "/grokbot", ...[...GUIDE_PAGES, ...COMPARE_PAGES].map(({ path }) => path)];

async function read(path: string): Promise<{ html: string; words: string; nodes: Node[] }> {
  const doc = agentDocFor(path);
  const html = await (doc === null ? publicPageResponse(publicPageFor(path)!, "GET") : agentDocResponse(doc, "GET")).text();
  return { html, words: words(html.slice(html.indexOf("<body"))), nodes: nodesIn(html) };
}

function nodesIn(html: string): Node[] {
  return JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!)["@graph"];
}

/** Letters and digits only, so a tag between two words cannot hide a match or make one. */
const bare = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "");
const words = (html: string) =>
  bare(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/g, "")
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&"),
  );

const ofType = (nodes: Node[], type: string) => nodes.filter((node) => node["@type"] === type);

describe("the structured data on public pages", () => {
  it.each(PAGES)("%s says where it sits, ending at itself", async (path) => {
    const { nodes } = await read(path);
    const [trail, ...more] = ofType(nodes, "BreadcrumbList");
    expect(more).toEqual([]);
    const items = trail!.itemListElement as Node[];
    expect(items.map(({ position }) => position)).toEqual(items.map((_, index) => index + 1));
    expect(items[0]).toMatchObject({ name: "Context", item: "https://context.lc/" });
    expect(items.at(-1)!.item).toBe(`https://context.lc${path}`);
    if (path !== "/guides") expect(items[1]).toMatchObject({ name: "Guides", item: "https://context.lc/guides" });
  });

  it.each(PAGES)("%s shows every question, answer and step its data has", async (path) => {
    const { html, words: shown, nodes } = await read(path);
    for (const { name, acceptedAnswer } of ofType(nodes, "FAQPage").flatMap((node) => node.mainEntity as Node[])) {
      expect(shown).toContain(bare(name));
      expect(acceptedAnswer.text).not.toBe("");
      expect(shown).toContain(bare(acceptedAnswer.text));
    }
    for (const { name, text, url } of ofType(nodes, "HowTo").flatMap((node) => node.step as Node[])) {
      expect(shown).toContain(bare(name));
      expect(text).not.toBe("");
      expect(shown).toContain(bare(text));
      expect(html).toContain(`id="${url.split("#")[1]}"`);
    }
  });

  it("gives steps to the step-by-step guides and questions to the pages that have them", async () => {
    const steps: Record<string, number> = {};
    const questions: Record<string, number> = {};
    for (const path of PAGES) {
      const { nodes } = await read(path);
      for (const node of ofType(nodes, "HowTo")) steps[path] = node.step.length;
      for (const node of ofType(nodes, "FAQPage")) questions[path] = node.mainEntity.length;
    }
    expect(Object.keys(steps)).toEqual(expect.arrayContaining(["/guides/start-here", "/guides/claude-code", "/guides/mcp-configuration"]));
    expect(steps["/guides/start-here"]).toBe(4);
    expect(steps["/guides/mcp-configuration"]).toBe(8);
    expect(questions["/guides"]).toBe(4);
    expect(questions["/shared-ai-memory"]).toBeGreaterThan(0);
    for (const { path, markdown } of GUIDE_PAGES) {
      expect(questions[path] !== undefined, path).toBe(/^## Questions$/m.test(markdown));
    }
  });

  it("puts a guide kept outside /guides straight under the homepage", () => {
    const html = renderGuidePageHtml({ ...GUIDE_PAGES[0]!, path: "/elsewhere/example", title: "Example" });
    const [trail] = ofType(nodesIn(html), "BreadcrumbList");
    expect((trail!.itemListElement as Node[]).map(({ name }) => name)).toEqual(["Context", "Example"]);
  });

  it("has every guide in llms-full.txt", () => {
    for (const { markdown } of GUIDE_PAGES) expect(LLMS_FULL_TEXT).toContain(markdown);
  });
});

describe("reading a page's markdown", () => {
  it("takes questions only from its Questions section", () => {
    const page = "# T\n\n## One\n\n### Not a question\n\nNo.\n\n## Questions\n\n### Is it **free**?\n\nYes, see [plans](/plans).\n\n- `one`\n\n## After\n\n### Nor this\n\nNo.\n";
    expect(questionsOf(page)).toEqual([{ question: "Is it free?", answer: "Yes, see plans. one" }]);
    expect(pageFaqJsonLd("# T\n\n## One\n\nWords.", "/x")).toBeNull();
  });

  it("does not take a comment in a code block for a heading", () => {
    expect(stepsOf("## 1. A\n\n```sh\n## 2. not a step\n```\n\n## 2. B\n\nDone.").map(({ name }) => name)).toEqual(["A", "B"]);
  });

  it("makes no steps out of a guide with fewer than two", () => {
    expect(howToJsonLd("T", "/x", stepsOf("## 1. A\n\nOnly."))).toBeNull();
    expect(howToJsonLd("T", "/x", stepsOf("## A\n\nWords.\n\n## B\n\nWords."))).toBeNull();
  });

  it("reads a table as its cells, with no table marks", () => {
    expect(plainWords("Names:\n\n| Note | Page |\n| --- | --- |\n| `index` | Your homepage |\n\nDone.")).toBe("Names: Note, Page; index, Your homepage; Done.");
    for (const { markdown, steps } of GUIDE_PAGES) {
      for (const { text } of stepsOf(markdown, steps)) expect(text).not.toMatch(/\| |---|\*\*|```/);
    }
  });

  it("keeps the words and drops the marks", () => {
    expect(plainWords("Run:\n\n```sh\nclaude mcp add\n```\n\n**Then** open `x`.")).toBe("Run: claude mcp add Then open x.");
  });
});
