/**
 * The three SEO/AEO guide pages under `/guides/<slug>` (Bug Basher brief,
 * `guides-publish-brief`). Each page's text is the claim-checked draft,
 * verbatim, from the body under the draft's Status block. The markdown is the
 * source: the HTML page and the `.md` twin are both built from it, so they
 * cannot drift. Unknown `/guides/*` addresses are 404.
 */

import { GUIDE_ORIGIN } from "./agentPrimer";
import { markdownToHtml } from "./agentDocs";

export interface GuidePage {
  slug: string;
  markdown: string;
}

const CLAUDE_CODE_GUIDE = `# Use Context in Claude Code, so every session starts knowing your work

Claude Code forgets everything between sessions unless you tell it where to look.
Context is shared Markdown notes that Claude Code reads and writes over MCP, so a
new session starts knowing your projects, decisions, and history instead of
asking you to explain them again.

## What it is

- **One MCP endpoint:** \`https://mcp.context.lc/mcp\`. Sign-in is OAuth.
- **The tools.** Connected clients are instructed to call \`orient\` first: your front
  page, recent activity, and a map of the context. Then \`search\` (your notes),
  \`fetch\` (read a note), \`write\` (create and update notes), \`manage\`
  (move, archive, share, invite), and \`send\` (email, or a calendar change that
  tells someone — each waits for your yes).
- **Plain Markdown you own.** Notes live in files you can download as folders.
  One connection reaches every workspace your account belongs to, addressed as
  \`@name\`.

## Set it up

In a terminal:

\`\`\`
claude mcp add --transport http context https://mcp.context.lc/mcp
\`\`\`

Then, in Claude Code, run \`/mcp\` and sign in. (You can also run
\`claude mcp login context\`.) The browser opens, you approve, and Claude Code
stores the token. Do not pass \`--header\` — a bearer header skips OAuth, and
this server signs in with OAuth only.

Where the command saves it:

- \`--scope local\` is the default. This project, this user, in \`~/.claude.json\`.
- \`--scope user\` uses it in every project on this computer, still only for
  this user.
- \`--scope project\` writes \`.mcp.json\` in the repo. That shares the server
  address with the team. It does not share the sign-in — each person runs
  \`/mcp\` and signs in as themselves.

## How a session uses it

1. **Orient first.** Claude Code calls \`orient\` and reads your front page and
   folder map before answering anything about you or your work.
2. **Search before asking.** If the answer may already be in your notes,
   Claude Code searches them instead of asking you to re-explain.
3. **Write back what it learns.** Decisions and facts go into your notes.
   Pass the etag back so a concurrent edit is caught.

## Workspaces: one per project

A workspace is one tree of notes, addressed as \`@name\`. A personal workspace
belongs to one person; a shared workspace has several members. Use a separate
shared workspace per project, business, or family.

One connection reaches every workspace you belong to. Say \`context: "@name"\`
to work in that one.

## Sharing and privacy

- Context does not charge for an account.
- The owner of a shared workspace invites the other person, as an editor or a
  member. Editors change team notes. Members read them.
- Notes can be shared with the workspace's team or with named people, and
  folders can be limited to owners. An agent gets the access of the person
  who approved it, never more. No setting publishes a whole workspace to the internet, though Website publish (Settings › Website) and no-sign-in links for single notes are both shipped.

## What Context does not do

Context does not sort, file, or act on your notes by itself. It is the shared
memory your agents read and write. The agent does the work; Context holds what
it learned so the next session starts where the last one stopped.

## Links

- MCP endpoint: \`https://mcp.context.lc/mcp\`
- Full Claude guide: <https://context.lc/claude>
- Agent guide: <https://context.lc/agents>
- Short index: <https://context.lc/llms.txt>
`;

const MCP_CONFIGURATION_GUIDE = `# Connect to Context over MCP

- **MCP endpoint:** \`https://mcp.context.lc/mcp\`
- **Sign-in:** OAuth.

Context is a remote MCP server: ChatGPT, Claude, and Codex connect to the
endpoint above and read and write the same notes. Context does not charge for
an account.

## Claude Code

In a terminal:

\`\`\`
claude mcp add --transport http context https://mcp.context.lc/mcp
\`\`\`

Then, in Claude Code, run \`/mcp\` and sign in. You can also run
\`claude mcp login context\`. The browser opens, you approve, and Claude Code
stores the token. Do not pass \`--header\` — a bearer header skips OAuth.

- \`--scope local\` (default): this project, this user, in \`~/.claude.json\`.
- \`--scope user\`: every project on this computer, still only for this user.
- \`--scope project\`: writes \`.mcp.json\` in the repo. That shares the server
  address with the team. It does not share the sign-in — each person runs
  \`/mcp\` and signs in as themselves.

Full guide: <https://context.lc/claude>

## Claude (claude.ai and the desktop app)

1. Open Customize, then Connectors. (On Pro and Max: **+ Add**, then **Add
   custom connector**.)
2. Name it Context.
3. Server URL: \`https://mcp.context.lc/mcp\`
4. Choose sign-in (now, or when needed). Do not choose "No sign in".
5. OAuth client: **Register automatically**.
6. Leave request headers empty.
7. Add it, then sign in to Context and approve.

Turn the connector on for a chat from the + menu, then Connectors.

On Team and Enterprise, an Owner or Primary Owner adds it first (Organization
settings, then Connectors, Add, Custom, Web, same URL, Register automatically).
Each member then opens Customize, then Connectors, and presses Connect, signing
in with their own Context account.

Full guide: <https://context.lc/claude>

## ChatGPT and Codex

Context isn't an approved ChatGPT connector yet, so connecting currently
requires ChatGPT Developer Mode. Open [chatgpt.com/plugins](https://chatgpt.com/plugins), press Add, then
Add custom MCP server. Name it Context, enter the server URL above, and
choose OAuth.

## Any other MCP client

Add a remote (HTTP) server at the server URL above and let it sign in with
OAuth. In a JSON config:

\`\`\`json
{"mcpServers": {"context": {"url": "https://mcp.context.lc/mcp"}}}
\`\`\`

The browser opens to context.lc, you sign in, and you approve the client.

## What a connection reaches

- One connection reaches every workspace your account belongs to, addressed as
  \`@name\`. Pass \`context: "@name"\` on a tool call to work in that one.
- Notes are plain Markdown you own. You can download everything as folders.

## The tools

Connected clients are instructed to call \`orient\` first.

- \`orient\`: your front page, recent activity, a map of the context, and the
  workspaces this connection reaches.
- \`search\`: your notes.
- \`fetch\`: read a note by path. It returns an etag.
- \`write\`: create and update notes. Pass the etag back so a concurrent edit
  is caught.
- \`manage\`: move, archive, share, invite people.
- \`send\`: steps outside Context that cannot be taken back, such as an email
  or a calendar change that tells someone. Each waits for your yes.

## Links

- MCP endpoint: \`https://mcp.context.lc/mcp\`
- Agent guide: <https://context.lc/agents>
- Claude guide: <https://context.lc/claude>
- Shared AI memory: <https://context.lc/shared-ai-memory>
- Short index: <https://context.lc/llms.txt>
- Everything in one file: <https://context.lc/llms-full.txt>
`;

const ZERO_CURATION_GUIDE = `# Zero curation: nobody files anything, and the next agent still knows

Most "memory for AI" products ask you to curate: tag things, file things,
write summaries, keep a second brain tidy or it stops working. Context does
not ask for that. There is no curation step, because the agent does the
retrieving itself, at the moment it needs it, from the same plain files you
already keep.

## What actually happens in a session

1. **The agent orients.** Connected clients are instructed to call \`orient\`
   first. \`orient\` returns your front page, recent activity, and a map of the
   context — plus the workspaces this connection reaches. That is the whole
   "loading your context" step. No export, no paste, no summary written by hand.
2. **The agent searches before it asks.** \`search\` finds notes in your
   workspaces. If the answer may already be in your notes, the agent searches
   them instead of asking you to re-explain. \`fetch\` then reads one note by path.
3. **The agent writes back what it learns.** \`write\` creates and updates
   notes, and passes the etag back so a concurrent edit is caught. The next
   agent — a different tool, a different day — starts where this one stopped.

That loop is the entire mechanism. Orient, search, fetch, write back. Nothing
is filed or tagged by a person in between.

## What the person does instead of curating

One thing, and it is a file you own: \`index.md\`, an ordinary Markdown file at
the root of your workspace — your front page. It is never generated for you.
Agents are told to add to it rather than replace it.

Folders are a suggestion, not a schema. Bring your own structure: people
structure their context however they like.

## What Context does not do

- **It does not sort or file your notes.** Auto-organize was deleted; there is
  no auto-filing reorganizing your workspace.
- **It does not act on its own.** \`send\` — email, or a calendar change that
  tells someone, anything outside Context that cannot be taken back — waits
  for your yes, every time.
- **It does not decide who sees what.** Notes can be shared with the
  workspace's team or with named people, and folders can be limited to
  owners. An agent gets the access of the person who approved it, never more.
  No setting publishes a whole workspace to the internet, though Website publish (Settings › Website) and no-sign-in links for single notes are both shipped.
- **Your files stay yours.** You can download everything as folders — free to
  download as folders anytime. The search index is disposable:
  rebuilding or deleting it never changes the Markdown.

## Why this holds across tools

One MCP endpoint — \`https://mcp.context.lc/mcp\`, OAuth sign-in — reaches the
same notes from ChatGPT, Claude, Claude Code, and Codex. One connection
reaches every workspace your account belongs to, addressed as \`@name\`. A new
agent starts out knowing your work because it reads the same files the last
one wrote.
`;

export const GUIDE_PAGES: readonly GuidePage[] = [
  { slug: "claude-code", markdown: CLAUDE_CODE_GUIDE },
  { slug: "mcp-configuration", markdown: MCP_CONFIGURATION_GUIDE },
  { slug: "zero-curation", markdown: ZERO_CURATION_GUIDE },
];

/** The sitemap and llms.txt addresses: each page's HTML and its markdown twin. */
export const GUIDE_PATHS: readonly string[] = GUIDE_PAGES.flatMap((page) => [
  `/guides/${page.slug}`,
  `/guides/${page.slug}.md`,
]);

export type GuideRoute =
  | { kind: "page"; page: GuidePage; markdown: boolean }
  | { kind: "unknown" }
  | null;

/**
 * `/guides/<slug>` and `/guides/<slug>.md`. Trailing slash folds; query is
 * ignored. Null when the path is not under `/guides/` at all; `unknown` for
 * any other address under it (a 404).
 */
export function guideRouteFor(pathname: string): GuideRoute {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (!path.startsWith("/guides/") && path !== "/guides") return null;
  const match = /^\/guides\/([^/]+?)(\.md)?$/.exec(path);
  if (match === null) return { kind: "unknown" };
  const page = GUIDE_PAGES.find((candidate) => candidate.slug === match[1]);
  if (page === undefined) return { kind: "unknown" };
  return { kind: "page", page, markdown: match[2] !== undefined };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The title is the page's own H1 (the brief: the inner H1 is the page title). */
export function guideTitle(markdown: string): string {
  return /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? "Context";
}

/** The lede: the first paragraph under the H1, as one line. */
export function guideLede(markdown: string): string {
  const body = markdown.replace(/^#\s+.+$/m, "").trim();
  const paragraph = body.split(/\n\s*\n/)[0] ?? "";
  return paragraph.replace(/\s+/g, " ").replace(/\*\*/g, "").trim();
}

/** The HTML page: head tags, JSON-LD, and the same markdown the twin serves. */
export function renderGuidePageHtml(page: GuidePage): string {
  const url = `${GUIDE_ORIGIN}/guides/${page.slug}`;
  const title = guideTitle(page.markdown);
  const description = guideLede(page.markdown);
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "TechArticle",
      headline: title,
      description,
      url,
      mainEntityOfPage: url,
      datePublished: "2026-12-17",
      publisher: { "@type": "Organization", name: "Context.LC" },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Context.LC", item: GUIDE_ORIGIN },
        { "@type": "ListItem", position: 2, name: "Guides", item: `${GUIDE_ORIGIN}/guides` },
        { "@type": "ListItem", position: 3, name: title, item: url },
      ],
    },
  ];
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | Context.LC</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="article">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${GUIDE_ORIGIN}/og-card.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${GUIDE_ORIGIN}/og-card.png">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>
<style>
body{margin:0 auto;max-width:42rem;padding:32px 20px 64px;font:18px/1.5 ui-sans-serif,system-ui,sans-serif;color:#1A1714;background:#FFFDF9}
h1{font-size:2rem;line-height:1.15;font-weight:500}
h2{font-size:1.25rem;margin-top:1.6em}
a{color:#3B5BDB;text-decoration:none}
a:hover,a:focus-visible{text-decoration:underline}
code,pre{font-family:ui-monospace,monospace;font-size:.9em}
pre{padding:12px 14px;background:#F4F0EA;overflow:auto}
p,li{margin:.4em 0}
footer{margin-top:32px;border-top:1px solid #E4DED4}
footer a{display:inline-block;padding:12px 0;font-size:.85rem}
/* Phone layout: a 44px tap area per link, and list rows far enough apart that two never overlap. */
@media (max-width:879px){main a{position:relative;padding:12px 0}li:has(a){margin:20px 0}}
</style>
</head>
<body>
<main>
${markdownToHtml(page.markdown)}
</main>
<footer><a href="/guides/${page.slug}.md">Markdown</a></footer>
</body>
</html>
`;
}

/** Sitemap and robots-facing constants live in publicPages.ts; this serves one guide. */
export function guideResponse(page: GuidePage, markdown: boolean, method: string): Response {
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const body = markdown ? page.markdown : renderGuidePageHtml(page);
  const type = markdown ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8";
  const headers = {
    "Content-Type": type,
    "Cache-Control": "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
  };
  return new Response(method === "HEAD" ? null : body, { status: 200, headers });
}
