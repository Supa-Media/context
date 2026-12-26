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

import { CLAUDE_CODE_ADD, MCP_ENDPOINT } from "./agentFront";
import { markdownToHtml } from "./agentDocs";
import { GUIDE_PAGES, GUIDE_PATHS, guideFor, type GuidePage } from "./guides";
import { escapeHtml } from "./preview/meta";
import { faqJsonLd, FREE_ACCOUNT_SENTENCE, type FaqEntry } from "./faq";

export const ORIGIN = "https://context.lc";

export type PublicPageName = "sitemap" | "shared-ai-memory" | "mcp" | "mcp-md" | "guides" | "faq" | { guide: GuidePage; markdown: boolean };

export const SITEMAP_PATH = "/sitemap.xml";
export const SHARED_MEMORY_PATH = "/shared-ai-memory";
/** Where a person or an agent learns the endpoint. Bare `/connect` moves here (`route.ts`). */
export const MCP_PAGE_PATH = "/mcp";
export const MCP_MARKDOWN_PATH = "/mcp.md";
/** The list of search guides. */
export const GUIDES_PATH = "/guides";
export const FAQ_PATH = "/faq";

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
  FAQ_PATH,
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
  if (path === FAQ_PATH) return "faq";
  return path === SHARED_MEMORY_PATH ? "shared-ai-memory" : path === MCP_PAGE_PATH ? "mcp" : null;
}

export const SITEMAP_XML =
  `<?xml version="1.0" encoding="UTF-8"?>\n` +
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  SITEMAP_PATHS.map((path) => `  <url><loc>${ORIGIN}${path}</loc></url>\n`).join("") +
  `</urlset>\n`;

export const SHARED_MEMORY_TITLE = "Shared memory for AI agents: notes your AI tools can share";
export const SHARED_MEMORY_DESCRIPTION = "Context is a shared notes workspace for people, groups, and their AI tools. The notes are plain Markdown files you own.";
export const SHARED_MEMORY_H1 = SHARED_MEMORY_TITLE;

/** The page's questions: shown on the page and, word for word, in its FAQPage data. */
export const SHARED_MEMORY_FAQ: readonly FaqEntry[] = [
  { question: "Is this the same as memory built into my AI assistant?", answer: "No. Memory held only inside an assistant is separate from shared notes. Context keeps plain Markdown notes that connected clients can read and write when their permissions and capabilities allow, and you can open and edit the files yourself." },
  { question: "Can ChatGPT and Claude share the same memory?", answer: "They can use the same notes if your ChatGPT setup allows a custom MCP connection. OpenAI lists full custom MCP connections on ChatGPT web for Business and Enterprise/Edu. A workspace admin or owner can create them; Enterprise/Edu admins can authorize selected members. Connect both to https://mcp.context.lc/mcp and sign in to the same Context account. What each can do depends on the app and permissions." },
  { question: "Who owns the notes?", answer: "You do. They are plain Markdown, and you can download a copy of your notes as folders, free." },
  { question: "Can my team share the same memory?", answer: "Yes. A shared workspace holds one tree of notes for a team, family, or project, with owner, editor, and member roles, and private, team, or named-people visibility per note and folder." },
  { question: "What does it cost to start?", answer: "Context does not charge for an account." },
];

/** The page's prose, as markdown. The FAQ section is built from SHARED_MEMORY_FAQ. */
export const SHARED_MEMORY_MARKDOWN = `# ${SHARED_MEMORY_H1}

Context (context.lc) is a shared notes workspace for people, groups, and the AI tools they use. The notes are plain Markdown files you own. Connected clients can read and write the same notes when their permissions and capabilities allow; a new session can use what earlier sessions saved.

## What "shared memory" should mean

Memory held only inside an assistant is separate from shared notes.

Shared memory is different: one set of notes that more than one AI tool can use, and that you can share with other people. A new session, in a different tool, can use what earlier sessions saved, when its permissions and capabilities allow.

Three questions tell the kinds apart:

1. Can you open and edit what it remembers, in plain files with real names?
2. Can your different tools read the same memory, or does each tool keep its own?
3. Can you download a copy and take it with you?

## How Context works

- Notes are plain Markdown files in storage you own. You can download a copy of your notes as folders, free.
- Context is a remote MCP server. Connected clients, such as Claude, Claude Code, ChatGPT (on plans that allow custom servers), Codex and Grok Build (formerly Cursor), can read and write the same notes when their permissions and capabilities allow.
- A workspace is one tree of notes, addressed as \`@name\`: your handle is your personal workspace, and a team, family, or project gets a shared one. One connection reaches the workspaces available to your account and that connection.
- Each note and folder is private (owners only), shared with the workspace's team, or shared with named people. A connection is subject to your workspace permissions and the access you grant it, including your choice about private notes.
- Context does not charge for an account. Anyone can sign up at context.lc.

## How a session uses the shared memory

The server has six tools. Agents can be instructed to call \`orient\`, search notes and save updates: \`orient\` gives your front page, recent work, a folder map and the workspaces the connection reaches, \`search\` finds notes by words and by meaning, \`fetch\` reads them, and \`write\` saves. What a later session can use depends on its client, its permissions and what was saved.

## Connect your tools

Add a remote MCP server at \`https://mcp.context.lc/mcp\` and sign in with OAuth. Depending on the client and connection, it registers itself during sign-in, with no API key, client id or client secret to paste, and you choose whether it may read notes you marked private. You can revoke it later in Context's settings.

- Claude: Customize, then Connectors, then add a custom connector with that URL, OAuth, Automatic registration.
- Claude Code: \`claude mcp add --transport http context https://mcp.context.lc/mcp\`, then \`/mcp\` to sign in.
- ChatGPT: OpenAI lists full custom MCP connections on ChatGPT web for Business and Enterprise/Edu. A workspace admin or owner can create them; Enterprise/Edu admins can authorize selected members. Available actions depend on the app and permissions.
- Grok Build (formerly Cursor): add the same server address as a remote MCP server.
- Other clients supporting remote MCP over streamable HTTP and OAuth: add the same address. Setup depends on the client.

## Questions

${SHARED_MEMORY_FAQ.map((entry) => `### ${entry.question}\n\n${entry.answer}`).join("\n\n")}

## Related guides

- [Connect your AI tools to Context](/guides/mcp-configuration)
- [Stop re-explaining your project](/guides/zero-curation)
`;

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
    },
    faqJsonLd(SHARED_MEMORY_FAQ, `${SHARED_MEMORY_URL}#faq`),
  ],
};

export const MCP_PAGE_TITLE = "Connect to Context.LC over MCP";
export const MCP_PAGE_DESCRIPTION =
  `Connect ChatGPT, Claude, Grok Build (formerly Cursor), or another MCP client to Context.LC. MCP endpoint: ${MCP_ENDPOINT}. ` +
  "Streamable HTTP, OAuth sign-in, no API key.";

/**
 * The page's words, as markdown: served as they are at `/mcp.md` and rendered
 * at `/mcp`. Links are absolute so the markdown reads the same anywhere.
 */
export const MCP_PAGE_MARKDOWN = `# ${MCP_PAGE_TITLE}

- MCP endpoint: \`${MCP_ENDPOINT}\`
- Transport: Streamable HTTP
- Auth: OAuth (no API key)

Guides: [Set up Context in Claude](${ORIGIN}/claude), [Set up Context in Grok Bot](${ORIGIN}/agents), [Shared AI memory](${ORIGIN}${SHARED_MEMORY_PATH}), [Share notes between Claude Code and other AI tools](${ORIGIN}/guides/claude-code), [Connect every AI tool you use](${ORIGIN}/guides/mcp-configuration), and [Stop re-explaining your project](${ORIGIN}/guides/zero-curation).

## What this is

Context.LC is shared Markdown notes for people, groups, and the AI tools they use. It is a remote MCP server: ChatGPT (on plans that allow custom servers), Claude, Grok Build (formerly Cursor), and other MCP-compatible clients connect to the endpoint above and read and write the same notes.

## Add it to a client

1. In the client, add a custom connector (a remote MCP server).
2. Server URL: \`${MCP_ENDPOINT}\`
3. Leave the client id, client secret, and headers empty. Context registers the client during sign-in.
4. Sign in to your Context account when the client opens the approval page.

In Claude Code:

\`\`\`
${CLAUDE_CODE_ADD}
\`\`\`

Then run \`/mcp\` and sign in.

## What a connection reaches

- One connection reaches every workspace your account belongs to, addressed as \`@name\`.
- Each client you connect signs in on its own.
- Notes are plain Markdown in storage you own. You can download everything as folders.
- ${FREE_ACCOUNT_SENTENCE}
`;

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
  markdown: string;
  jsonLd: unknown;
  /** Styles only this page needs. */
  css?: string;
}

/** One public page: its markdown in a head of its own, with its structured data beside it. */
function renderPublicHtml(page: PublicHtmlPage): string {
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${page.url}">
<link rel="icon" href="${ORIGIN}/favicon.ico" sizes="48x48">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Context.LC">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${page.url}">
<meta property="og:image" content="${ORIGIN}/og/card.png">
<meta name="twitter:card" content="summary_large_image">
${jsonLdScript(page.jsonLd)}
<style>
body{margin:0 auto;max-width:42rem;padding:32px 20px 64px;font:18px/1.5 ui-sans-serif,system-ui,sans-serif;color:#1A1714;background:#FFFDF9}
h1{font-size:2rem;line-height:1.15;font-weight:500}
h2{font-size:1.25rem;margin-top:1.6em}
h3{font-size:1.05rem;margin-top:1.2em}
a{color:#2A45CF}
code,pre{font-family:ui-monospace,monospace;font-size:.9em}
pre{padding:12px 14px;background:#F4F0EA;overflow:auto}
p,li{margin:.4em 0}
${page.css ?? ""}</style>
</head>
<body>
<nav><a href="/">Context.LC</a> · <a href="${MCP_PAGE_PATH}">Connect over MCP</a> · <a href="/claude">Claude guide</a> · <a href="/agents">Grok Bot guide</a> · <a href="${SHARED_MEMORY_PATH}">Shared AI memory</a> · <a href="/llms.txt">llms.txt</a></nav>
<main>
${markdownToHtml(page.markdown)}
</main>
</body>
</html>
`;
}

/** `/shared-ai-memory`: the markdown above, with the FAQ data beside it. */
export function renderSharedMemoryHtml(): string {
  return renderPublicHtml({
    title: SHARED_MEMORY_TITLE,
    description: SHARED_MEMORY_DESCRIPTION,
    url: SHARED_MEMORY_URL,
    markdown: SHARED_MEMORY_MARKDOWN,
    jsonLd: SHARED_MEMORY_JSON_LD,
  });
}

/** `/mcp`: the endpoint, the transport and the sign-in, first on the page. */
export function renderMcpPageHtml(): string {
  return renderPublicHtml({
    title: MCP_PAGE_TITLE,
    description: MCP_PAGE_DESCRIPTION,
    url: MCP_PAGE_URL,
    markdown: MCP_PAGE_MARKDOWN,
    jsonLd: MCP_PAGE_JSON_LD,
  });
}

/** Below 880 wide, a link's tap area is at least 44px (UI guide, section 5). */
const GUIDE_CSS =
  "@media (max-width:879px){nav{display:flex;flex-wrap:wrap;column-gap:20px;font-size:0}" +
  "nav a{display:flex;align-items:center;min-height:44px;font-size:16px}main a{padding:9px 0}main li > a:only-child{display:block}}\n";

export const GUIDES_TITLE = "Context guides: one set of notes for you, your team and your AI";
export const GUIDES_DESCRIPTION =
  "Guides to Context: connect Claude, ChatGPT and other AI tools to one set of shared notes, and stop explaining your project again.";

const GUIDES_URL = `${ORIGIN}${GUIDES_PATH}`;

/** The list at `/guides`: the question each search guide answers, and nothing else. */
export const GUIDES_MARKDOWN = `# Context guides

${GUIDE_PAGES.map((guide) => `- [${guide.title}](${ORIGIN}${guide.path})`).join("\n")}
- [Shared memory for AI agents](${ORIGIN}${SHARED_MEMORY_PATH})
- [Frequently asked questions](${ORIGIN}${FAQ_PATH})
`;

/** `/guides`: an indexable list of the guides. */
export function renderGuidesIndexHtml(): string {
  return renderPublicHtml({
    title: GUIDES_TITLE,
    description: GUIDES_DESCRIPTION,
    url: GUIDES_URL,
    markdown: GUIDES_MARKDOWN,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      "@id": `${GUIDES_URL}#webpage`,
      url: GUIDES_URL,
      name: "Context guides",
      isPartOf: { "@id": `${ORIGIN}/#website` },
    },
    css: GUIDE_CSS,
  });
}

export const FAQ_ENTRIES: readonly FaqEntry[] = [
  {
    "question": "What is Context?",
    "answer": "Context (context.lc, also written Context.LC) is a shared notes workspace for people, groups, and the AI tools they use. Notes are plain Markdown files you own. Connected clients can read and write the same notes when permitted, so a new session can use what earlier sessions saved."
  },
  {
    "question": "How is Context different from memory built into one AI assistant?",
    "answer": "Memory held only inside an assistant is separate from shared notes. Context keeps plain Markdown notes that connected clients, such as Claude, Claude Code, ChatGPT (on plans that allow custom servers), Codex and Grok Build (formerly Cursor), can read and write when permitted."
  },
  {
    "question": "Which AI tools can connect to Context?",
    "answer": "Clients supporting remote MCP over streamable HTTP and OAuth. The guides cover Claude and Claude Code, ChatGPT, Codex CLI and Grok Bot, and Grok Build (formerly Cursor) is another client that can connect. For ChatGPT, OpenAI lists full custom MCP connections on ChatGPT web for Business and Enterprise/Edu; a workspace admin or owner can create them, and Enterprise/Edu admins can authorize selected members."
  },
  {
    "question": "How do I connect an AI tool to Context?",
    "answer": "Add a remote MCP server at https://mcp.context.lc/mcp and sign in with OAuth. Depending on the client and connection, it registers itself during sign-in, with no API key, client id, or client secret to paste and no request header to set. In Claude: Customize, then Connectors, then add a custom connector with that URL, OAuth, Automatic registration. In Claude Code: claude mcp add --transport http context https://mcp.context.lc/mcp, then /mcp to sign in."
  },
  {
    "question": "Does Context cost anything?",
    "answer": "Context does not charge for an account; downloading notes as folders is free."
  },
  {
    "question": "Who owns my notes, and can I take them with me?",
    "answer": "Notes are plain Markdown in storage you own. You can download a copy as folders."
  },
  {
    "question": "What can a connected agent do in Context?",
    "answer": "The server has six tools. orient gives your front page, recent work, a folder map, and the workspaces the connection reaches. search searches notes by words and by meaning. fetch reads a note or folder. write creates and updates notes. manage moves and archives notes, changes who sees them, shares links, creates workspaces, and invites people. send handles actions such as email and calendar changes; approval depends on the action and client."
  },
  {
    "question": "How are workspaces organized?",
    "answer": "A workspace is one tree of notes, addressed as @name. Your handle is your personal workspace; a team, family, or project gets a shared workspace. One connection reaches the workspaces available to your account and that connection. Most workspaces use inbox/, projects/, areas/, resources/, and archive/ folders."
  },
  {
    "question": "Who can see my notes?",
    "answer": "Each note and folder is private (owners only), shared with the workspace's team, or shared with named people. A connection is subject to your workspace permissions and the access you grant it. Depending on the client and connection, you choose when you approve it whether it may read notes you marked private. You can revoke it later in Context's settings."
  },
  {
    "question": "What roles can people have in a workspace?",
    "answer": "An owner invites people and changes notes. An editor changes team notes. A member reads them."
  },
  {
    "question": "How does a new session pick up where the last one left off?",
    "answer": "Agents can be instructed to call orient, search your notes and save useful updates. What a later session can use depends on its client and on what earlier sessions saved."
  },
  {
    "question": "Is Context open source? Can I self-host it?",
    "answer": "The source code is public on GitHub under AGPL-3.0 or later; a few parts, including the plugin and command-line tool, are MIT. The gateway can be self-hosted."
  }
];

export function renderFaqHtml(): string {
  const url = `${ORIGIN}${FAQ_PATH}`;
  return renderPublicHtml({
    title: "Frequently asked questions | Context.LC",
    description: "Answers about Context, connected AI tools, your notes, and open source.",
    url,
    markdown: `# Frequently asked questions\n\n${FAQ_ENTRIES.map((entry) => `## ${entry.question}\n\n${entry.answer}`).join("\n\n")}`,
    jsonLd: { "@context": "https://schema.org", ...faqJsonLd(FAQ_ENTRIES, `${url}#faq`) },
    css: GUIDE_CSS,
  });
}

/** `/guides/<slug>`: the guide's markdown, as an article. */
export function renderGuidePageHtml(guide: GuidePage): string {
  const url = `${ORIGIN}${guide.path}`;
  return renderPublicHtml({
    title: guide.title,
    description: guide.description,
    url,
    markdown: guide.markdown,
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
    css: GUIDE_CSS,
  });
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
          : page === "faq"
            ? [renderFaqHtml(), "text/html; charset=utf-8"]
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
export const NOT_FOUND_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Not found | Context.LC</title>
<meta name="robots" content="noindex">
</head>
<body>
<main>
<h1>Not found</h1>
<p>There is no page at this address.</p>
<p><a href="${ORIGIN}/">Open Context.LC</a></p>
</main>
</body>
</html>
`;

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
