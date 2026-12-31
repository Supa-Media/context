/**
 * The public agent docs: one markdown source per guide, served as markdown
 * and as HTML, plus /llms.txt. No auth, and the words match the gateway.
 */
import { describe, expect, it } from "vitest";
import { MCP_ENDPOINT, injectAgentFront } from "./agentFront";
import {
  CLAUDE_MARKDOWN,
  GROK_MARKDOWN,
  AGENTS_MARKDOWN,
  LLMS_FULL_TEXT,
  LLMS_TEXT,
  agentDocFor,
  agentDocResponse,
} from "./agentDocs";
import { COMPARE_PAGES } from "./compare";
import { GUIDE_PAGES } from "./guides";
import { markdownToHtml } from "./markdown";

describe("agent docs", () => {
  it("marks each HTML guide with its visible heading and canonical URL", async () => {
    for (const doc of ["agents", "grokbot", "claude"] as const) {
      const html = await agentDocResponse(doc, "GET").text();
      const script = html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/);
      expect(script).not.toBeNull();
      const [data, trail] = JSON.parse(script![1]!)["@graph"];
      expect(data["@type"]).toBe("WebPage");
      expect(trail["@type"]).toBe("BreadcrumbList");
      expect(data.url).toBe(`https://context.lc/${doc}`);
      expect(html).toContain(`<h1>${data.name}</h1>`);
    }
  });

  it("llms.txt is plain text and points at both guides", async () => {
    const response = agentDocResponse("llms", "GET");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const body = await response.text();
    expect(body).toBe(LLMS_TEXT);
    expect(body).toContain("# Context");
    expect(body).toContain(MCP_ENDPOINT);
    expect(body).toContain("https://context.lc/grokbot.md");
    expect(body).toContain("https://context.lc/claude.md");
    expect(body).toContain("https://context.lc/agents");
    expect(body).toContain("https://context.lc/agents.md");
    expect(body).toContain("https://context.lc/grokbot)");
    expect(body).toContain("https://context.lc/llms-full.txt");
    expect(body).toContain("https://context.lc/claude");
    expect(body).toContain("orient");
    // Pablo's AEO draft: no links to pages a crawler gets as a sign-in stub.
    expect(body).not.toContain("/privacy");
    expect(body).not.toContain("/terms");
  });

  it("the agent primer says what Context is, where it connects, and the six tools", async () => {
    const response = agentDocResponse("agents-md", "GET");
    expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("Vary")).toBe("Accept");
    expect(await response.text()).toBe(AGENTS_MARKDOWN);
    expect(AGENTS_MARKDOWN).toContain("shared notes workspace");
    expect(AGENTS_MARKDOWN).toContain(`**Server URL:** \`${MCP_ENDPOINT}\``);
    expect(AGENTS_MARKDOWN).toContain("Context has an MCP server.");
    expect(AGENTS_MARKDOWN).toContain(`claude mcp add --transport http context ${MCP_ENDPOINT}`);
    for (const tool of ["orient", "search", "fetch", "write", "manage", "send"]) {
      expect(AGENTS_MARKDOWN).toContain(`- \`${tool}\`:`);
    }
    expect(AGENTS_MARKDOWN).toContain("Download as folders");
    // The owner's three layers (docs/decisions/vocabulary-and-workspaces.md).
    expect(AGENTS_MARKDOWN).toContain("## LLMs, agents and bots");
    for (const layer of ["- **LLM**:", "- **Agent**:", "- **Bot**:"]) expect(AGENTS_MARKDOWN).toContain(layer);
    expect(AGENTS_MARKDOWN).toContain("a bot's behavior comes from its design, not its model");
    expect(AGENTS_MARKDOWN).toContain("Agents and bots both connect over MCP, and use it differently.");
    expect(AGENTS_MARKDOWN).toContain("to the domain expert for it");
    expect(AGENTS_MARKDOWN).not.toContain("API key to paste, and");
  });

  it("llms-full.txt is the primer, both setup guides and the other guides, in one plain-text file", async () => {
    const response = agentDocResponse("llms-full", "GET");
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const body = await response.text();
    expect(body).toBe(LLMS_FULL_TEXT);
    expect(body.startsWith(AGENTS_MARKDOWN)).toBe(true);
    expect(body).toContain(CLAUDE_MARKDOWN);
    expect(body).toContain(GROK_MARKDOWN);
    for (const { markdown } of [...GUIDE_PAGES, ...COMPARE_PAGES]) expect(body.split(markdown)).toHaveLength(2);
  });

  it("names every new path, and folds a trailing slash", () => {
    expect(agentDocFor("/llms-full.txt")).toBe("llms-full");
    expect(agentDocFor("/agents.md")).toBe("agents-md");
    expect(agentDocFor("/grokbot")).toBe("grokbot");
    expect(agentDocFor("/grokbot/")).toBe("grokbot");
    expect(agentDocFor("/agents")).toBe("agents");
  });

  it("the markdown guides are text/markdown and name the real endpoint", async () => {
    for (const [doc, source] of [
      ["grok-md", GROK_MARKDOWN],
      ["claude-md", CLAUDE_MARKDOWN],
    ] as const) {
      const response = agentDocResponse(doc, "GET");
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
      expect(await response.text()).toBe(source);
      expect(source).toContain(MCP_ENDPOINT);
      expect(source).not.toContain("https://mcp.context.lc/mcp/chatgpt");
      expect(source).not.toContain("https://@name/");
    }
    expect(GROK_MARKDOWN).toContain("https://mcp.context.lc/@name/mcp");
  });

  it("the HTML pages are the markdown, not a second copy", async () => {
    // The title is in the page's header; everything under it is the article, unbroken.
    const words = (markdown: string) => markdownToHtml(markdown).replace(/^<h1>.*<\/h1>\n/, "");
    const grok = await agentDocResponse("grokbot", "GET").text();
    const claude = await agentDocResponse("claude", "GET").text();
    const agents = await agentDocResponse("agents", "GET").text();
    expect(agentDocResponse("agents", "GET").headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(agents).toContain(words(AGENTS_MARKDOWN));
    expect(agents).toContain("<h1>Context for AI agents</h1>");
    expect(agents).toContain(`<link rel="alternate" type="text/markdown" href="/agents.md">`);
    expect(agents).toContain(MCP_ENDPOINT);
    expect(grok).toContain(words(GROK_MARKDOWN));
    expect(claude).toContain(words(CLAUDE_MARKDOWN));
    expect(grok).toContain("<h1>Set up Context in Grok Bot</h1>");
    expect(claude).toContain("<h1>Set up Context in Claude</h1>");
    expect(grok).toContain(`<link rel="alternate" type="text/markdown" href="/grokbot.md">`);
    expect(claude).toContain(`<link rel="alternate" type="text/markdown" href="/claude.md">`);
    expect(grok).toContain(MCP_ENDPOINT);
    expect(claude).toContain("claude mcp add --transport http context https://mcp.context.lc/mcp");
  });

  it("does not ask for a session", () => {
    for (const doc of ["llms", "llms-full", "agents-md", "grok-md", "claude-md", "agents", "grokbot", "claude"] as const) {
      expect(agentDocResponse(doc, "GET").headers.get("WWW-Authenticate")).toBeNull();
      expect(agentDocResponse(doc, "POST").status).toBe(405);
    }
  });

  it("says only what the two clients actually do for a second account", () => {
    expect(GROK_MARKDOWN).toContain("Add a second account on the same connector");
    expect(GROK_MARKDOWN).toContain("Label each account with the person's name");
    expect(GROK_MARKDOWN).toContain("Tell the bot which label to use for whom");
    expect(GROK_MARKDOWN).toContain("does not use a cookie");
    expect(GROK_MARKDOWN).not.toContain("If this connector shows a way to add another account");
    expect(CLAUDE_MARKDOWN).toContain("Each member connects it and signs in with their own Context account");
    expect(CLAUDE_MARKDOWN).toContain("private notes stay private");
    expect(CLAUDE_MARKDOWN).toContain("One Claude login does not hold two Context accounts");
    expect(CLAUDE_MARKDOWN).not.toContain("separate Claude account");
    expect(CLAUDE_MARKDOWN).not.toContain("separate computer");
    expect(CLAUDE_MARKDOWN).toContain("Sign-in method: **OAuth**");
    expect(CLAUDE_MARKDOWN).toContain("OAuth client: **Automatic registration (DCR)**");
    expect(CLAUDE_MARKDOWN).toContain("with the same URL, OAuth and Automatic registration (DCR)");
    expect(AGENTS_MARKDOWN).toContain("Choose OAuth, then Automatic registration (DCR)");
    expect(CLAUDE_MARKDOWN).toContain("Free can add one");
  });

  it("escapes markup in the markdown renderer", () => {
    const html = markdownToHtml("# Hi\n\n<script>alert(1)</script>\n");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });

  it("the homepage's HTML names the endpoint and links the same guides the index does", () => {
    const html = injectAgentFront("<html><head></head><body></body></html>");
    for (const said of ['href="/agents"', 'href="/claude"', 'href="/llms.txt"', MCP_ENDPOINT]) expect(html).toContain(said);
  });
});
