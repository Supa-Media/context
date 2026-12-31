/**
 * Public agent docs, served by the router (no auth, no Expo shell).
 *
 * `/agents.md` (the primer, `agentPrimer.ts`), `/grokbot.md` and `/claude.md`
 * are the sources. `/agents`, `/grokbot` and `/claude` are those files
 * rendered as HTML, so the page and the markdown cannot drift. `/llms.txt` is
 * the index and `/llms-full.txt` is all three, the guides and the comparisons in one file.
 */

import { COMPARE_PAGES } from "./compare";
import { AGENTS_MARKDOWN, GUIDE_ORIGIN, LLMS_TEXT } from "./agentPrimer";
import { guideHtml } from "./guideFront";
import { GUIDE_PAGES } from "./guides";
import { publicHead } from "./publicHead";
import { CLAUDE_MARKDOWN, GROK_MARKDOWN } from "./setupGuides";
import { breadcrumbJsonLd, graph } from "./structuredData";

export { AGENTS_MARKDOWN, CLAUDE_MARKDOWN, GROK_MARKDOWN, GUIDE_ORIGIN, LLMS_TEXT };

export type AgentDocName =
  | "llms"
  | "llms-full"
  | "agents-md"
  | "grok-md"
  | "claude-md"
  | "agents"
  | "grokbot"
  | "claude";

const PATHS: ReadonlyMap<string, AgentDocName> = new Map([
  ["/llms.txt", "llms"],
  ["/llms-full.txt", "llms-full"],
  ["/agents.md", "agents-md"],
  ["/grokbot.md", "grok-md"],
  ["/claude.md", "claude-md"],
  ["/agents", "agents"],
  ["/grokbot", "grokbot"],
  ["/claude", "claude"],
]);

/** The doc a path asks for, or null. Trailing slash folds. Query is ignored. */
export function agentDocFor(pathname: string): AgentDocName | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PATHS.get(path) ?? null;
}

/** The primer, both setup guides, every guide and the comparisons, for an agent that reads one file. */
export const LLMS_FULL_TEXT = [AGENTS_MARKDOWN, CLAUDE_MARKDOWN, GROK_MARKDOWN, ...[...GUIDE_PAGES, ...COMPARE_PAGES].map(({ markdown }) => markdown)].join("\n---\n\n");

/** What a search result or a link card says under each title. Not drawn on the page. */
const DESCRIPTIONS = {
  "/agents": "How an AI agent connects to Context over MCP, what it can do once connected, and how to work well in someone's notes.",
  "/claude": "Add Context to Claude on the web, on your computer and in Claude Code, so your chats can read and write the same notes.",
  "/grokbot": "Add Context to Grok Bot once and sign in, so your bot reads and writes the same notes as you and your other AI tools.",
} as const;

/** A setup guide as a page. The markdown is the only prose on it, and the head links to it. */
function setupGuideHtml(path: keyof typeof DESCRIPTIONS, markdown: string): string {
  const title = /^#\s+(.+)$/m.exec(markdown)?.[1] ?? "Context";
  const url = `${GUIDE_ORIGIN}${path}`;
  return guideHtml(
    path,
    publicHead({
      title,
      description: DESCRIPTIONS[path],
      url,
      markdownUrl: `${path}.md`,
      jsonLd: graph(
        { "@type": "WebPage", "@id": `${url}#webpage`, url, name: title, description: DESCRIPTIONS[path], isPartOf: { "@id": `${GUIDE_ORIGIN}/#website` } },
        breadcrumbJsonLd([["Guides", "/guides"], [title, path]]),
      ),
    }),
  );
}

function htmlResponse(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function textResponse(body: string, type: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": type,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const MARKDOWN = "text/markdown; charset=utf-8";

function docResponse(doc: AgentDocName): Response {
  switch (doc) {
    case "llms":
      return textResponse(LLMS_TEXT, "text/plain; charset=utf-8");
    case "llms-full":
      return textResponse(LLMS_FULL_TEXT, "text/plain; charset=utf-8");
    case "agents-md": {
      // Also the homepage for an agent that asked for Markdown (`route.ts`), so
      // a cache keeps it apart from the app's HTML at the same address.
      const response = textResponse(AGENTS_MARKDOWN, MARKDOWN);
      response.headers.set("Vary", "Accept");
      return response;
    }
    case "grok-md":
      return textResponse(GROK_MARKDOWN, MARKDOWN);
    case "claude-md":
      return textResponse(CLAUDE_MARKDOWN, MARKDOWN);
    case "agents":
      return htmlResponse(setupGuideHtml("/agents", AGENTS_MARKDOWN));
    case "grokbot":
      return htmlResponse(setupGuideHtml("/grokbot", GROK_MARKDOWN));
    case "claude":
      return htmlResponse(setupGuideHtml("/claude", CLAUDE_MARKDOWN));
  }
}

/** The bytes for one doc. GET and HEAD only. */
export function agentDocResponse(doc: AgentDocName, method: string): Response {
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const full = docResponse(doc);
  if (method === "HEAD") return new Response(null, { status: 200, headers: full.headers });
  return full;
}
